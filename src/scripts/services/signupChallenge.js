export function requestSignupProof($http, email, { timeout } = {}) {
  const req = timeout
    ? $http.post("/manage/users/signup-challenge", { email }, { timeout })
    : $http.post("/manage/users/signup-challenge", { email });
  return req.then(
    ({ data }) => solveSignupChallenge(data, { timeout }),
    (error) => {
      // Let the frontend ship through the normal release flow before the
      // manager adds this endpoint. A manager that supports challenges never
      // takes this path; all other errors and rejected proofs fail closed.
      if (error.status === 404) return undefined;
      throw error;
    },
  );
}

export function submitSignup($http, email, password, { timeout } = {}) {
  email = email.trim().toLowerCase();
  return requestSignupProof($http, email, { timeout })
    .then((altcha) => {
      const body = {
        email,
        password,
        ...(altcha ? { altcha } : {}),
      };
      return timeout
        ? $http.post("/manage/users", body, { timeout })
        : $http.post("/manage/users", body);
    })
    .then((response) => response.data);
}

// Solve away from the UI thread; no third-party service receives form data.
export function solveSignupChallenge(
  challenge,
  { timeout: cancelPromise } = {},
) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const worker = new Worker(
      new URL("./signupChallenge.worker.js", import.meta.url),
      { type: "module" },
    );
    const finish = (error, solution) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate();
      if (error) reject(error);
      else {
        resolve(
          btoa(
            JSON.stringify({
              algorithm: challenge.algorithm,
              challenge: challenge.challenge,
              salt: challenge.salt,
              signature: challenge.signature,
              number: solution.number,
            }),
          ),
        );
      }
    };
    const timer = setTimeout(
      () => finish(new Error("Signup verification timed out")),
      60000,
    );
    if (cancelPromise && typeof cancelPromise.then === "function") {
      cancelPromise.then(() =>
        finish(
          Object.assign(new Error("Signup verification aborted"), {
            name: "AbortError",
            code: "ERROR_CEREMONY_ABORTED",
          }),
        ),
      );
    }
    worker.onerror = () => finish(new Error("Signup verification failed"));
    worker.onmessage = ({ data }) => {
      if (!data || !Number.isInteger(data.number)) {
        finish(new Error("Signup verification failed"));
      } else {
        finish(null, data);
      }
    };
    worker.postMessage({
      type: "work",
      payload: {
        algorithm: challenge.algorithm,
        challenge: challenge.challenge,
        salt: challenge.salt,
        max: challenge.maxnumber,
        start: 0,
      },
    });
  });
}
