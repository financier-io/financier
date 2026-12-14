import en from "./en.json";
import ca from "./ca.json";
import de from "./de.json";
import es from "./es.json";
import fr from "./fr.json";
import no from "./no.json";
import ru from "./ru.json";
import sv from "./sv.json";

const locales = { ca, de, es, fr, no, ru, sv };

describe("translations", () => {
  const enKeys = Object.keys(en).sort();

  for (const [code, messages] of Object.entries(locales)) {
    it(`${code}.json matches all keys in en.json with non-empty strings`, () => {
      expect(Object.keys(messages).sort()).toEqual(enKeys);

      for (const [key, value] of Object.entries(messages)) {
        expect(typeof value, `${code}.${key}`).toBe("string");
        expect(value.trim().length, `${code}.${key}`).toBeGreaterThan(0);
      }
    });
  }
});
