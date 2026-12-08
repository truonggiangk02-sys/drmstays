import { describe, expect, it } from "vitest";
import { checkAiStyle, STRONG_TELLS } from "@/lib/ai-style";

const messages = (text: string) => checkAiStyle(text).map(finding => finding.message);
const warns = (text: string) => checkAiStyle(text).filter(finding => finding.level === "warn");

/** Plain posts of about 600 words: sentences of very different length, real numbers, "we", named places. */
const humanParagraph = [
  "We rent studios on Do Ba, a lane in An Thuong, Da Nang. The walk to My Khe Beach takes about 20 minutes. Short, flat, and shaded in the morning.",
  "Our guests from Seoul and Berlin usually ask about noise first. At night the lane is quiet after 10, because the shops close early. Mi Quang Dung opens at 6.",
  "A studio of 30 m2 costs from 11,000,000 VND a month. We charge 4,000 VND per kWh for electricity. That is the whole story.",
  "Hai Chau is busier, with more cafes, but it is 15 minutes by Grab from the beach. Son Tra is greener and further out. We would choose An Thuong for a month-long stay, mostly because the lane stays calm even when the beach road fills up with tourists after sunset. Quiet matters.",
].join(" ");
const human = Array.from({ length: 5 }, () => humanParagraph).join("\n\n");

const machineParagraph = [
  "Nestled in the heart of Da Nang, An Thuong is a vibrant and bustling neighborhood that offers a wide variety of experiences.",
  "Moreover, the area boasts a comprehensive range of restaurants and cafes. Furthermore, travelers can seamlessly navigate the city. Additionally, it is a hidden gem.",
  "The area is great for travelers. The beach is close to the area. The streets are lively and fun. The food is delicious and diverse.",
  "It is not only a place to sleep, but also a place to experience the culture. Whether you're a solo traveler or a couple, you will love it!",
].join(" ");
const machine = Array.from({ length: 5 }, () => machineParagraph).join("\n\n");

describe("R28: machine-made writing", () => {
  it("passes a post written by someone who was there", () => expect(warns(human)).toEqual([]));
  it("flags stock phrases, naming the phrase", () => {
    const found = messages(machine).join("\n");
    for (const phrase of ["nestled", "vibrant", "bustling", "hidden gem", "seamlessly", "whether you're"]) expect(found.toLowerCase(), phrase).toContain(phrase);
  });
  it("flags piled-up connectives and filler words", () => expect(messages(machine).some(message => message.includes("từ nối"))).toBe(true));
  it("flags a stock opening and a stock closing", () => {
    expect(messages("In today's fast-paced world, finding a home is hard. " + human).some(message => message.includes("Câu đầu bài"))).toBe(true);
    expect(messages(human + "\n\n## Final thoughts\n\nSo, whether you stay a week or a year, we hope this helps.").some(message => message.includes("tổng kết"))).toBe(true);
  });
  it("flags a post with no numbers, no 'we' and almost no names", () => {
    const flat = Array.from({ length: 45 }, () => "The apartment is clean and the street is quiet and the host is friendly to guests").join(". ") + ".";
    const found = messages(flat).join("\n");
    expect(found).toContain("con số");
    expect(found).toContain("we / our");
    expect(found).toContain("tên riêng");
  });
  it("flags sentences that are all about the same length", () => {
    const even = Array.from({ length: 24 }, (_, i) => `Guest number ${i} likes the quiet lane near the beach in Da Nang a lot`).join(". ") + ".";
    expect(messages(even).some(message => message.includes("dài gần bằng nhau"))).toBe(true);
  });
  it("flags three sentences in a row that start with the same word", () => {
    expect(messages(human + "\n\nThe lane is calm. The shops close early. The beach is far.").some(message => message.includes("cùng mở bằng"))).toBe(true);
  });
  it("flags too many long dashes and exclamation marks", () => {
    expect(messages(human + "\n\n" + Array.from({ length: 8 }, () => "It is quiet — really quiet").join(". ")).some(message => message.includes("gạch dài"))).toBe(true);
    expect(messages(human + "\n\nGreat! Lovely! Perfect!").some(message => message.includes("chấm than"))).toBe(true);
  });
  it("gives the place of a stock phrase so the editor can jump to it", () => {
    const text = human + "\n\nIt is a hidden gem of the city.";
    const finding = checkAiStyle(text).find(item => item.message.includes("hidden gem"))!;
    expect(text.slice(finding.offset, finding.offset! + finding.length!).toLowerCase()).toBe("hidden gem");
  });
  it("does not count tables, code or link addresses", () => {
    const text = human + "\n\n| Area | seamless |\n| --- | --- |\n\n[map](https://example.com/vibrant-hidden-gem)";
    expect(messages(text).join(" ")).not.toContain("vibrant");
    expect(messages(text).join(" ")).not.toContain("hidden gem");
  });
  it("handles a typographic apostrophe the same way", () => expect(messages(human + "\n\nWhether you’re alone or not.").join(" ")).toContain("whether you"));
  it("has a long list of stock phrases, all lower case", () => {
    expect(STRONG_TELLS.length).toBeGreaterThan(40);
    for (const phrase of STRONG_TELLS) expect(phrase, phrase).toBe(phrase.toLowerCase());
  });
});
