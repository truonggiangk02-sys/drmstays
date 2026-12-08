/*
 * Rule R28: writing that reads as machine-made, and posts with too little real detail.
 *
 * Google does not punish a post because an AI wrote it. It punishes pages that say nothing a reader could not find
 * anywhere else, made in bulk. Detectors that guess "AI or human" are unreliable and are not used here. This rule
 * looks for two things a reviewer can fix:
 *   1. the habits of machine writing (stock phrases, stock openings and endings, the same sentence shape over and over);
 *   2. too little that is concrete (few numbers, no "we", no sign that someone was really there).
 *
 * It only ever warns, never blocks: the reviewer decides. Pure functions, safe to run in the browser.
 */

export type StyleFinding = { level: 'warn' | 'ok'; message: string; offset?: number; length?: number };

/** One finding per habit found, or a single "ok". */
export const AI_STYLE_CODE = 'R28';

/** Phrases that are almost always filler when they appear in travel and rental writing. One hit is enough to flag. */
export const STRONG_TELLS: readonly string[] = [
  'nestled', 'hidden gem', 'hidden gems', 'vibrant', 'bustling', 'delve', 'embark', 'tapestry', 'paradise',
  'look no further', 'whether you\'re', 'whether you are', 'in today\'s world', 'in today\'s fast-paced', 'in the ever-evolving',
  'ever-evolving', 'it\'s important to note', 'it is important to note', 'it\'s worth noting', 'it is worth noting',
  'when it comes to', 'game-changer', 'game changer', 'unlock the', 'elevate your', 'seamless', 'seamlessly',
  'a testament to', 'testament to', 'navigate the', 'realm of', 'treasure trove', 'immerse yourself', 'steeped in',
  'melting pot', 'bucket list', 'must-visit', 'must-see', 'unparalleled', 'unforgettable', 'breathtaking', 'stunning',
  'rich history', 'rich culture', 'rich tapestry', 'at the end of the day', 'take your .{0,20} to the next level',
  'in a nutshell', 'dive into', 'let\'s dive', 'picture this', 'imagine waking up', 'oasis of', 'sanctuary',
  'a feast for the', 'catering to all', 'something for everyone', 'cater to every',
];

/** Milder words: fine once, a habit when they pile up. Flagged from three hits. */
export const SOFT_TELLS: readonly string[] = [
  'moreover', 'furthermore', 'additionally', 'overall', 'ultimately', 'essentially', 'notably', 'indeed',
  'a variety of', 'a wide range of', 'a wide variety', 'plenty of options', 'numerous', 'myriad', 'countless',
  'boasts', 'offers a', 'ensure', 'ensuring', 'enhance', 'leverage', 'robust', 'comprehensive', 'crucial', 'pivotal',
  'journey', 'experience the', 'discover the', 'explore the', 'vibe',
];

const OPENINGS = /^(?:in today's|are you (?:looking|planning|searching)|imagine|picture this|let's dive|welcome to|if you're (?:looking|planning)|looking for)/i;
const CLOSINGS = /^(?:in conclusion|to sum up|in summary|final thoughts|conclusion|ready to|so,? whether|all in all|in short)\b/i;

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Phrase as a regex: whole words, apostrophes of either kind. Patterns that already contain `.{` are used as written. */
function phraseRegex(phrase: string): RegExp {
  const source = phrase.includes('.{') ? phrase : escapeRegex(phrase).replace(/'/g, "['’]");
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${source})(?![\\p{L}\\p{N}])`, 'giu');
}
const STRONG = STRONG_TELLS.map(phraseRegex);
const SOFT = SOFT_TELLS.map(phraseRegex);

/** The prose of a post: code, tables, links' addresses, images and the Markdown marks are blanked out, so positions still match. */
function proseMask(body: string): string {
  let fence = false;
  return body.split('\n').map(line => {
    if (/^\s*```/.test(line)) { fence = !fence; return line.replace(/[^\n]/g, ' '); }
    if (fence || /^\s*\|/.test(line)) return line.replace(/[^\n]/g, ' ');
    return line.replace(/!\[[^\]]*\]\([^)]*\)/g, m => ' '.repeat(m.length)).replace(/\(https?:[^)\s]*\)|\(\/[^)\s]*\)/g, m => ' '.repeat(m.length));
  }).join('\n');
}

type Sentence = { text: string; offset: number; words: number };
/** Sentences of the paragraphs (not headings or list marks), with their position in the body. */
function sentences(masked: string): Sentence[] {
  const out: Sentence[] = [];
  let offset = 0;
  for (const line of masked.split('\n')) {
    const trimmed = line.trim();
    if (trimmed && !/^#{1,6}\s/.test(trimmed) && !/^[-*+]\s/.test(trimmed) && !/^\d+\.\s/.test(trimmed) && !/^>/.test(trimmed)) {
      const regex = /[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(line))) {
        const text = match[0].trim();
        const count = text.split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word)).length;
        if (count) out.push({ text, offset: offset + match.index + match[0].indexOf(text), words: count });
      }
    }
    offset += line.length + 1;
  }
  return out;
}

const wordCount = (text: string) => text.split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word)).length;

export function checkAiStyle(body: string): StyleFinding[] {
  const masked = proseMask(body);
  const total = wordCount(masked);
  const found: StyleFinding[] = [];
  const warn = (message: string, at?: { offset: number; length: number }) => found.push({ level: 'warn', message, ...(at ?? {}) });

  // 1. Stock phrases
  const strong = new Map<string, { offset: number; length: number; count: number }>();
  for (const regex of STRONG) {
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(masked))) {
      const key = match[0].toLowerCase();
      const seen = strong.get(key);
      if (seen) seen.count += 1; else strong.set(key, { offset: match.index, length: match[0].length, count: 1 });
    }
  }
  for (const [phrase, at] of strong) warn(`Cụm từ sáo rỗng hay gặp ở văn AI: "${phrase}"${at.count > 1 ? ` (${at.count} lần)` : ''}. Thay bằng một chi tiết cụ thể (số, tên, khoảng cách).`, at);

  const soft: Array<{ phrase: string; offset: number; length: number }> = [];
  for (const regex of SOFT) {
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(masked))) soft.push({ phrase: match[0].toLowerCase(), offset: match.index, length: match[0].length });
  }
  if (soft.length >= 3) {
    const names = [...new Set(soft.map(item => item.phrase))].slice(0, 6).join('", "');
    warn(`Nhiều từ nối và từ "tô vẽ" dồn lại (${soft.length} chỗ: "${names}"). Mỗi từ riêng thì ổn, dồn nhiều thì đọc ra giọng máy. Bỏ bớt, viết thẳng hơn.`, soft[0]);
  }

  const list = sentences(masked);

  // 2. Stock opening and ending
  const first = list[0];
  if (first && OPENINGS.test(first.text)) warn(`Câu đầu bài mở theo khuôn quen của AI ("${first.text.slice(0, 40)}…"). Mở bằng câu trả lời thẳng vào câu hỏi của bài.`, { offset: first.offset, length: first.text.length });
  const lastParagraph = masked.split('\n').map(line => line.trim()).filter(line => line && !/^#/.test(line)).pop() || '';
  const lastHeading = [...masked.matchAll(/^#{2,3}\s+(.+)$/gm)].pop()?.[1] ?? '';
  if (CLOSINGS.test(lastHeading.trim()) || /^(?:in conclusion|to sum up|in summary|all in all)\b/i.test(lastParagraph)) warn('Bài kết bằng đoạn tổng kết kiểu "In conclusion / Final thoughts". Bỏ đoạn này; kết bằng một việc khách làm tiếp (liên hệ, xem trang căn hộ).');

  // 3. The same sentence shape over and over
  if (list.length >= 15) {
    const lengths = list.map(item => item.words);
    const mean = lengths.reduce((a, b) => a + b, 0) / lengths.length;
    const sd = Math.sqrt(lengths.reduce((a, b) => a + (b - mean) ** 2, 0) / lengths.length);
    if (sd < 4.5) warn(`Các câu dài gần bằng nhau (độ lệch ${sd.toFixed(1)} từ, trung bình ${mean.toFixed(0)} từ). Người viết thật xen câu rất ngắn với câu dài. Thử thêm vài câu 3–6 từ.`);
  }
  for (let i = 0; i + 2 < list.length; i++) {
    const open = (item: Sentence) => item.text.split(/\s+/)[0].toLowerCase().replace(/[^\p{L}]/gu, '');
    if (open(list[i]) && open(list[i]) === open(list[i + 1]) && open(list[i]) === open(list[i + 2]) && open(list[i]) !== 'we') { warn(`Ba câu liền nhau cùng mở bằng "${list[i].text.split(/\s+/)[0]}". Đổi cách mở câu.`, { offset: list[i].offset, length: list[i + 2].offset + list[i + 2].text.length - list[i].offset }); break; }
  }
  const dashes = (masked.match(/—/g) || []).length;
  if (total >= 300 && dashes / (total / 1000) > 3) warn(`Dùng dấu gạch dài "—" ${dashes} lần (${(dashes / (total / 1000)).toFixed(1)} lần mỗi 1.000 từ). AI hay lạm dụng dấu này; thay bằng dấu phẩy, dấu chấm hoặc ngoặc.`);
  const notJust = masked.match(/\bnot (?:only|just)\b[^.!?]{0,80}\b(?:but|it's|it is)\b/gi) || [];
  if (notJust.length >= 2) warn(`Cấu trúc "not only … but also / not just … it's …" lặp ${notJust.length} lần. Chỉ giữ nếu thật sự cần.`);
  const threes = masked.match(/\b[\p{L}'-]+(?: [\p{L}'-]+){0,2}, [\p{L}'-]+(?: [\p{L}'-]+){0,2},? (?:and|or) [\p{L}'-]+/gu) || [];
  if (total >= 400 && threes.length / (total / 1000) > 9) warn(`Nhiều danh sách ba món "A, B and C" (${threes.length} chỗ). AI hay ép mọi thứ thành ba ý; để số ý đúng như thực tế.`);
  const exclaims = (masked.match(/!/g) || []).length;
  if (exclaims > 2) warn(`Có ${exclaims} dấu chấm than. Giọng chủ nhà thật thường bình tĩnh hơn; bỏ bớt.`);

  // 4. Too little that is real
  if (total >= 500) {
    const digits = (masked.match(/\b\d[\d.,]*\b/g) || []).length;
    if (digits / (total / 100) < 0.4) warn(`Rất ít con số cụ thể (${digits} số trong ${total} từ). Thêm khoảng cách, phút đi bộ, giá, diện tích, giờ mở cửa lấy từ Kho dữ liệu.`);
    const voice = (masked.match(/\b(?:we|our|i|my|us)\b/gi) || []).length;
    if (voice === 0) warn('Không có "we / our / I" nào: bài chưa nghe như người đã ở đó. Thêm trải nghiệm thật của đội DRM Stays ("our guests often ask", "we walk this route").');
    const proper = new Set((masked.match(/(?<=[a-z,;] )[A-Z][\p{L}]+(?: [A-Z][\p{L}]+)*/gu) || []).map(name => name.toLowerCase()));
    if (proper.size < 4) warn(`Chỉ có ${proper.size} tên riêng (địa danh, quán, tòa nhà) trong bài. Bài nhiều chi tiết địa phương thì AI và Google tin hơn.`);
  }

  return found.length ? found : [{ level: 'ok', message: 'Không thấy lối viết AI rõ rệt và bài có chi tiết cụ thể.' }];
}
