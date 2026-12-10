import { beforeEach, describe, expect, it, vi } from "vitest";
import { catalogPrices, faqPrices } from "@/lib/known-prices";
import { checkAiStyle } from "@/lib/ai-style";
import { findVndAmounts } from "@/lib/blog-check";
import { createD1 } from "./helpers/d1";
import { resetEnvBeforeEach, setEnv } from "./helpers/env";

resetEnvBeforeEach();
beforeEach(() => { vi.restoreAllMocks(); });

describe("known prices for rule R18", () => {
  it("takes room-type and room prices and deposits from the catalog", () => {
    const prices = catalogPrices([{ types: [{ priceFrom: 11_000_000, depositVnd: 11_000_000, rooms: [{ monthlyPrice: 12_000_000 }] }], rooms: [{ monthlyPrice: 15_000_000, depositVnd: null }] }]);
    expect(prices.sort((a, b) => a - b)).toEqual([11_000_000, 12_000_000, 15_000_000]);
  });
  it("takes the amounts the FAQ states (electricity per kWh, service fee), so they are not reported as unknown", async () => {
    const d1 = createD1([[/FROM site_content_items WHERE section/, { all: [
      { id: "f1", title_vi: "", title_en: "How are electricity, water and other fees charged?", body_vi: "", body_en: "Electricity is 4,000 VND per kWh. Water, wifi and cleaning are 120,000 VND per person per month.", published: 1, deleted: 0, position: 1 },
    ] }]]);
    setEnv({ DB: d1.db });
    const known = await faqPrices();
    expect(known).toEqual(expect.arrayContaining([4000, 120000]));
    const text = "Electricity is 4,000 VND/kWh and the fee is 120,000 VND. Two people pay 240,000 VND.";
    const flagged = findVndAmounts(text, known).filter(item => !item.known).map(item => item.value);
    expect(flagged).toEqual([240000]); // the sum the post worked out itself is still for the reviewer to check
  });
});

describe("R28 does not flag real lists", () => {
  it("leaves lists of amenities and languages alone", () => {
    const text = Array.from({ length: 6 }, () => "We have a kitchen, washing machine and air conditioning in every studio. We speak English, Korean and Russian. The fee covers water, wifi and cleaning twice a month, so you pay 120,000 VND. Guests from Seoul and Berlin often ask about it.").join("\n\n");
    expect(checkAiStyle(text).some(finding => finding.message.includes("ba món"))).toBe(false);
  });
});
