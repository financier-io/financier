describe("User verification requests", () => {
  let User;
  let $httpBackend;

  beforeEach(angular.mock.module("financier"));
  beforeEach(inject((_User_, _$httpBackend_) => {
    User = _User_;
    $httpBackend = _$httpBackend_;
  }));

  afterEach(() => {
    $httpBackend.verifyNoOutstandingExpectation();
    $httpBackend.verifyNoOutstandingRequest();
  });

  it("verifies with the email token alone", () => {
    $httpBackend
      .expectPOST("/manage/users/verify", { token: "mailbox-token" })
      .respond(200, "OK");
    let result;
    User.verifyEmail("mailbox-token").then((response) => {
      result = response;
    });
    $httpBackend.flush();
    expect(result).toBe("OK");
  });

  it("sends X-Step-Up-Token header on requestChangeEmail and deleteAccount when provided", () => {
    $httpBackend
      .expectPOST(
        "/manage/users/account/change-email",
        { email: "new@example.com" },
        (headers) => headers["X-Step-Up-Token"] === "step-up-123",
      )
      .respond(202, "Accepted");
    let changeRes;
    User.requestChangeEmail("NEW@example.com", {
      stepUpToken: "step-up-123",
    }).then((res) => {
      changeRes = res;
    });
    $httpBackend.flush();
    expect(changeRes).toBe("Accepted");

    $httpBackend
      .expectDELETE(
        "/manage/users/account",
        (headers) => headers["X-Step-Up-Token"] === "step-up-456",
      )
      .respond(200, { ok: true });
    let deleteRes;
    User.deleteAccount({ stepUpToken: "step-up-456" }).then((res) => {
      deleteRes = res;
    });
    $httpBackend.flush();
    expect(deleteRes).toEqual({ ok: true });
  });
});
