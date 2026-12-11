'use strict';

/**
 * v9 Deterministic Post-Assembly Curriculum Enricher & Hygiene Pipeline
 * - Idempotent: runs identically inside scripts/build-curriculum.js (after createPracticeDay + frozen qid assignment)
 *   OR standalone (`node scripts/v9-curriculum-patches.js`) directly on data/curriculum.js when extracted-s1-s15.json is absent.
 * - Preserves 100% of 5,038 frozen QIDs (data/qid-freeze-map.json) and 1,142 unique VIDs (0 v.en mutations).
 * - Applies all semantic fixes registered in data/qid-revisions.json, verified 2k-1 90->180 day remaps,
 *   S1-S4 {en,vi} bilingual grammar examples (0 Vietnamese TTS leaks), 240 S1-S4 sentenceBuild Vietnamese cues,
 *   compressed Odd/Even grammar formula sheets (<=140w Odd / <=90w Even), 18 curated post-exam dialogues,
 *   expanded A1-A2 dialogues, lexical prompt weaving, 200 non-colliding Even-Fill cue rewrites,
 *   clean hints (0 censored ___), Set A/B vocab tiering, practiceCoreQids / examCoreQids, titleShort <= 48ch,
 *   and strict dash/emoji copy hygiene.
 */

const fs = require('fs');
const path = require('path');
const { hintLeaksAnswer } = require('./generate-practice-days.js');

const ROOT = path.resolve(__dirname, '..');
const QID_REVISIONS_PATH = path.join(ROOT, 'data', 'qid-revisions.json');
const QID_FREEZE_PATH = path.join(ROOT, 'data', 'qid-freeze-map.json');

function pad2(n) {
  return String(n).padStart(2, '0');
}

function stripHtml(str) {
  return String(str == null ? '' : str)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normPrompt(str) {
  return stripHtml(str).replace(/\s+/g, ' ').trim().toLowerCase();
}

function wordCount(str) {
  const clean = stripHtml(str);
  return clean ? clean.split(/\s+/).filter(Boolean).length : 0;
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const BANNED_EMOJI_RE = /[\u{2728}\u{1F680}\u{1F525}\u{1F4A1}\u{1F3AF}\u{1F389}\u{2B50}\u{1F3C6}\u{1F4DA}\u{1F4AA}\u{1F9E0}\u{26A1}\u{1F31F}\u{1F4AF}\u{1F44F}\u{1F64C}\u{1F4CC}\u{1F517}\u{1F50A}]/gu;

function fixForeignGlitches(str) {
  if (typeof str !== 'string' || !str) return str;
  return str
    .replace(/by next червня/g, 'by next June')
    .replace(/Hệ thống التام Tương lai/g, 'Hệ thống Hoàn thành Tương lai')
    .replace(/مạo từ/g, 'mạo từ')
    .replace(/спи chi phí khấu hao/g, 'ghi giảm chi phí khấu hao')
    .replace(/It \+被动 \+ to V/g, 'It + bị động + to V');
}

function sanitizeDisplayDash(str) {
  if (typeof str !== 'string' || !str) return str;
  return fixForeignGlitches(str)
    .replace(/\u2194/g, '\u21C4')
    .replace(BANNED_EMOJI_RE, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\s*\u2014\s*/g, ' · ')
    .replace(/\s+\u2013\s+/g, ' · ')
    .replace(/(\s·\s){2,}/g, ' · ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function sanitizeHtmlDisplayDash(html) {
  if (typeof html !== 'string' || !html) return html;
  return fixForeignGlitches(html)
    .replace(/\u2194/g, '\u21C4')
    .replace(BANNED_EMOJI_RE, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\s*\u2014\s*/g, ' · ')
    .replace(/\s+\u2013\s+/g, ' · ')
    .replace(/➔/g, '→')
    .replace(/->/g, '→')
    .trim();
}

/* ==========================================================================
 * 1. Registered Semantic Question Revisions (Synced with data/qid-revisions.json)
 * ========================================================================== */

const SEMANTIC_QID_PATCHES = {
  q_758efcbd: {
    day: 1,
    sentence: 'She usually ___ (walk) to school every morning.',
    answer: 'walks',
    hint: 'Dấu hiệu "usually ... every morning" chỉ thói quen ở Hiện tại đơn; chủ ngữ số ít "She" thêm -s.',
    alternatives: null
  },
  q_60815602: {
    day: 1,
    sentence: 'Look! The children ___ (play) football in the yard right now.',
    answer: 'are playing',
    hint: 'Dấu hiệu "Look! ... right now" dùng Hiện tại tiếp diễn với chủ ngữ số nhiều "The children".',
    alternatives: null
  },
  q_7c989a21: {
    day: 1,
    sentence: 'My brother ___ (not / like) bitter coffee.',
    answer: 'does not like',
    hint: 'Phủ định Hiện tại đơn với chủ ngữ số ít "My brother": mượn trợ động từ phủ định + V nguyên mẫu.',
    alternatives: ["doesn't like"]
  },
  q_e12f08ac: {
    day: 1,
    sentence: '___ (be) your parents at home at the moment?',
    answer: 'Are',
    hint: 'Câu hỏi Yes/No với động từ to be ở hiện tại đi cùng chủ ngữ số nhiều "your parents".',
    alternatives: null
  },
  q_ca2d4793: {
    day: 1,
    sentence: 'We ___ (know) the answer to this question now.',
    answer: 'know',
    hint: 'Động từ trạng thái chỉ nhận thức không chia tiếp diễn dù có "now"; chủ ngữ "We" giữ nguyên mẫu.',
    alternatives: null
  },
  q_1b2d1c9b: {
    day: 11,
    sentence: 'Next week, our class ___ (visit) the science museum.',
    answer: 'will visit',
    hint: 'Ôn tập Thì tương lai đơn với dấu hiệu "Next week" (Ngày 05): trợ động từ tương lai + V nguyên mẫu.',
    alternatives: ['is going to visit']
  },
  q_10d16585: {
    day: 17,
    sentence: 'I bought ___ (a/an/the) apple yesterday.',
    answer: 'an',
    hint: 'Trước danh từ đếm được số ít "apple" bắt đầu bằng nguyên âm /æ/, dùng mạo từ bất định phù hợp.',
    alternatives: null
  },
  q_08791fea: {
    day: 126,
    sentence: '___ (điền mạo từ phù hợp; nếu rỗng gõ x) social mobility is widely considered a benchmark of an egalitarian society.',
    answer: 'Ø (Zero article)',
    hint: 'Cụm danh từ trừu tượng "social mobility" mang nghĩa khái quát chung nên không dùng mạo từ (gõ x).',
    alternatives: ['x', 'Ø', 'zero article', 'no article', 'none', 'rỗng']
  }
};

/* ==========================================================================
 * 2. Curated Compact Titles (titleShort <= 48 chars for all 180 Days)
 * ========================================================================== */

const ODD_TITLE_SHORT = {
  1: 'Hiện tại đơn & Hiện tại tiếp diễn',
  3: 'Quá khứ đơn & Tiếp diễn (When/While)',
  5: 'Tương lai đơn (Will) & Be going to',
  7: 'Thì Hiện tại hoàn thành',
  9: 'Thi Cột mốc 1: Ma trận 6 Thì Cốt lõi',
  11: 'Động từ chỉ sở thích + V-ing / to V',
  13: 'So sánh hơn & So sánh nhất',
  15: 'Mạo từ: A, An, The & Mạo từ rỗng',
  17: 'Từ để hỏi Wh- & Câu hỏi đuôi',
  19: 'Thi Cột mốc 2: So sánh, Mạo từ & Hỏi đuôi',
  21: 'Câu đơn, Câu ghép & Câu phức',
  23: 'Khuyết thiếu: Should, Must & Have to',
  25: 'Câu điều kiện Loại 1 & Unless',
  27: 'Câu điều kiện Loại 2 (Giả định hiện tại)',
  29: 'Thi Cột mốc 3: Hoàn thành Chặng A2',
  31: 'Thể bị động: Hiện tại & Quá khứ',
  33: 'Thể bị động: Hoàn thành, Tương lai & Modal',
  35: 'Câu tường thuật: Dạng Câu kể',
  37: 'Câu tường thuật: Câu hỏi Yes/No & Wh-',
  39: 'Thi Cột mốc 4: Bị động & Tường thuật',
  41: 'Thì Tương lai tiếp diễn',
  43: 'Suy đoán hiện tại: Must, Might, Can\'t',
  45: 'Used to + V & Be/Get used to + V-ing',
  47: 'Cụm động từ thông dụng (Phrasal Verbs)',
  49: 'Thi Cột mốc 5: Tương lai, Suy đoán & Cụm V',
  51: 'Danh động từ (V-ing) & Nguyên mẫu (to V)',
  53: 'Lượng từ: Much, Many, Few, Little',
  55: 'Giới từ In/On/At & Câu cảm thán',
  57: 'Cấu trúc Cầu khiến: Make, Let, Have, Get',
  59: 'Thi Cột mốc 6: Tốt nghiệp Chuẩn B1',
  61: 'Quá khứ hoàn thành · Lịch sử & Khám phá',
  63: 'Quá khứ hoàn thành vs Đơn · Tiểu sử',
  65: 'Quá khứ hoàn thành tiếp diễn · Báo chí',
  67: 'Câu điều kiện Loại 3 · Bước ngoặt',
  69: 'Thi Cột mốc 7: Ngày 61–68 · Sự nghiệp',
  71: 'Câu điều kiện Hỗn hợp · Tài chính',
  73: 'Cấu trúc Wish & If Only · Đô thị',
  75: 'Suy luận Quá khứ (Past Modals) · Khảo cổ',
  77: 'Đánh giá Quá khứ (Should have V3) · Dự án',
  79: 'Thi Cột mốc 8: Ngày 71–78 · Nơi làm việc',
  81: 'Mệnh đề Quan hệ · Kiến trúc & Di sản',
  83: 'Rút gọn Mệnh đề Quan hệ · Khí hậu',
  85: 'Giới từ + Whom/Which · Pháp luật',
  87: 'Mệnh đề Phân từ · Y học & Dinh dưỡng',
  89: 'Thi Cột mốc 9: Ngày 81–88 · Bền vững',
  91: 'Tương lai hoàn thành · Khám phá Vũ trụ',
  93: 'Tương lai hoàn thành tiếp diễn · AI',
  95: 'Cầu khiến & Bị động Nâng cao · Hậu cần',
  97: 'Bị động Khách quan · Truyền thông',
  99: 'Thi Cột mốc 10: Ngày 91–98 · Xã hội mới',
  101: 'Động từ Tường thuật Nâng cao · Ngoại giao',
  103: 'Thức Giả định Hiện tại · Chính sách công',
  105: 'Giả định Lùi thì & Had better · Tâm lý',
  107: 'Câu Chẻ Nhấn mạnh · Nghệ thuật & Phim',
  109: 'Thi Cột mốc 11: Ngày 101–108 · Lãnh đạo',
  111: 'Đảo ngữ Phủ định 1 · Văn học & Tự sự',
  113: 'Đảo ngữ Phủ định 2 · Hàng không',
  115: 'Đảo ngữ Điều kiện · Chiến lược & Hợp đồng',
  117: 'Mệnh đề Nhượng bộ Nâng cao · Khởi nghiệp',
  119: 'Thi Cột mốc 12: Tổng kết Chặng 5 B1+',
  121: 'Mệnh đề Mục đích & Kết quả Học thuật',
  123: 'Mệnh đề Lý do & Tương phản Đối xứng',
  125: 'Mạo từ Nâng cao & Quy chiếu Khái quát',
  127: 'Lượng từ Chính xác trong Thống kê',
  129: 'Thi Cột mốc 13: Ôn tập Ngày 121–128',
  131: 'Hòa hợp Chủ ngữ - Động từ Phức tạp',
  133: 'So sánh Nâng cao & Bổ ngữ Mức độ',
  135: 'Danh động từ & Nguyên mẫu Hoàn thành',
  137: 'Nguyên mẫu & Danh động từ Bị động',
  139: 'Thi Cột mốc 14: Ôn tập Ngày 131–138',
  141: 'Danh từ hóa trong Văn viết Học thuật',
  143: 'Ngôn ngữ Rào đón Học thuật (Hedging)',
  145: 'Từ nối Diễn ngôn & Liên từ Lập luận',
  147: 'Phép Tỉnh lược & Thế từ Học thuật',
  149: 'Thi Cột mốc 15: Ôn tập Ngày 141–148',
  151: 'Cụm động từ 1: Điều hành & Tài chính',
  153: 'Cụm động từ 2: Phân tích & Khoa học',
  155: 'Kết hợp từ 1: Động từ + Danh từ',
  157: 'Kết hợp từ 2: Trạng từ & Giới từ Pháp lý',
  159: 'Thi Cột mốc 16: Ôn tập Ngày 151–158',
  161: 'Thành ngữ trong Ngữ cảnh Trang trọng',
  163: 'Cấu tạo từ: Tiền tố & Hậu tố Học thuật',
  165: 'Cấu trúc Song hành & Cú pháp Cân đối',
  167: 'Chuyển đổi Phong cách Trang trọng B2',
  169: 'Thi Cột mốc 17: Ôn tập Ngày 161–168',
  171: 'Tổng hợp Thì & Thể Phân tích Học thuật',
  173: 'Câu phức Đa tầng & Cụm đồng vị ngữ',
  175: 'Biến đổi Cấu trúc & Bẫy Sửa lỗi B2',
  177: 'Tổng hợp Ngữ pháp & Từ vựng Chuẩn B2',
  179: 'Thi Cột mốc 18: Tốt nghiệp Lộ trình A1–B2'
};

function computeTitleShort(dayObj) {
  if (!dayObj.isPractice) {
    const s = ODD_TITLE_SHORT[dayObj.day] || sanitizeDisplayDash(dayObj.title).slice(0, 48).trim();
    return s.length <= 48 ? s : s.slice(0, 48).trim();
  }
  const oddDayNum = dayObj.reviewOfDay || (dayObj.day - 1);
  const baseShort = ODD_TITLE_SHORT[oddDayNum] || 'Kiến thức trọng tâm';
  if (oddDayNum % 10 === 9) {
    const examNo = Math.round((oddDayNum + 1) / 10);
    const tail = baseShort.replace(/^Thi Cột mốc \d+:\s*/i, '').trim();
    const cand = `Chữa đề Cột mốc ${examNo}: ${tail}`;
    if (cand.length <= 48) return cand;
    return `Chữa đề & Tổng ôn Cột mốc ${examNo}`;
  }
  const fullPractice = `Thực hành: ${baseShort}`;
  if (fullPractice.length <= 48) return fullPractice;
  const coreOnly = baseShort.split(' · ')[0].trim();
  const compactPractice = `Thực hành: ${coreOnly}`;
  return compactPractice.length <= 48 ? compactPractice : coreOnly.slice(0, 48).trim();
}

/* ==========================================================================
 * 3. S1-S4 Pure-English Bilingual Grammar Examples (Zero VI in ex.en!)
 * ========================================================================== */

const S1_S4_BILINGUAL_EXAMPLES = {
  1: [
    { en: 'What <b>does</b> he <b>do</b> in his free time? He usually <b>plays</b> chess.', vi: 'Hiện tại đơn (thói quen): Anh ấy làm gì khi rảnh? Anh ấy thường chơi cờ vua.' },
    { en: '<b>Are</b> you <b>making</b> paper flowers right now? Yes, I <b>am</b>.', vi: 'Hiện tại tiếp diễn (đang diễn ra): Bạn đang làm hoa giấy ngay lúc này à? Ừ, đúng rồi.' },
    { en: 'She <b>knows</b> the village well and <b>loves</b> its peaceful countryside.', vi: 'Động từ trạng thái (know, love): Không chia dạng V-ing dù ở hiện tại.' }
  ],
  3: [
    { en: 'I <b>was studying</b> in my room <b>when</b> the lights <b>went</b> out.', vi: 'Hành động cắt ngang (When): Tôi đang học bài trong phòng thì đèn vụt tắt.' },
    { en: '<b>While</b> my mom <b>was cooking</b>, my dad <b>was reading</b> the news.', vi: 'Hai hành động song song (While): Trong lúc mẹ đang nấu ăn thì bố đang đọc tin tức.' },
    { en: 'Rescue workers <b>evacuated</b> the villagers before the flood <b>arrived</b>.', vi: 'Chuỗi sự kiện đã hoàn tất trong quá khứ: Nhân viên cứu hộ đã sơ tán dân làng trước khi lũ về.' }
  ],
  5: [
    { en: 'The phone is ringing. I <b>will answer</b> it right away!', vi: 'Quyết định bộc phát lúc nói (Will): Điện thoại đang reo, tôi sẽ nghe ngay!' },
    { en: 'Look at those dark clouds! It <b>is going to rain</b> soon.', vi: 'Dự đoán có bằng chứng trực quan (Be going to): Nhìn mây đen kìa, trời sắp mưa rồi.' },
    { en: 'Our club <b>is going to recycle</b> plastic bottles this Sunday.', vi: 'Kế hoạch đã chuẩn bị trước: Câu lạc bộ của chúng tôi dự định tái chế chai nhựa Chủ nhật này.' }
  ],
  7: [
    { en: '<b>Have</b> you <b>ever tried</b> a virtual reality headset? No, I <b>have never used</b> one.', vi: 'Trải nghiệm tính đến hiện tại (ever/never): Bạn đã từng thử kính thực tế ảo chưa?' },
    { en: 'We <b>have lived</b> in this neighborhood <b>since</b> 2021 (<b>for</b> five years).', vi: 'Hành động bắt đầu trong quá khứ và kéo dài đến nay (since + mốc / for + khoảng thời gian).' },
    { en: 'She <b>has just received</b> a discount voucher for online shopping.', vi: 'Sự việc vừa mới xảy ra (just/already/yet): Cô ấy vừa nhận được phiếu giảm giá mua hàng trực tuyến.' }
  ],
  9: [
    { en: 'While I <b>was reviewing</b> my notes last night, the power <b>went</b> out.', vi: 'Phối hợp Quá khứ tiếp diễn & Quá khứ đơn: Đang ôn bài tối qua thì mất điện.' },
    { en: 'She <b>started</b> learning English three years ago, so she <b>has learned</b> it <b>for</b> three years.', vi: 'Chuyển đổi tương đương giữa Quá khứ đơn (ago) và Hiện tại hoàn thành (for/since).' },
    { en: 'Look at the schedule! The train <b>leaves</b> at 7 AM, and I <b>am going to pack</b> tonight.', vi: 'Phân biệt lịch trình cố định (Hiện tại đơn) và dự định cá nhân (Be going to).' }
  ],
  11: [
    { en: 'She <b>fancies hanging out</b> with close friends in her leisure time.', vi: 'Nhóm động từ sở thích (adore, fancy, enjoy, detest, don\'t mind) đi kèm V-ing.' },
    { en: 'My brother is <b>keen on</b> sports, while I am <b>fond of reading</b> novels.', vi: 'Cụm tính từ sở thích có giới từ (keen on, fond of, hooked on, addicted to) + V-ing.' },
    { en: 'I <b>would like to join</b> the DIY workshop this Saturday.', vi: 'Cấu trúc lịch sự có would (would like / would love / would prefer) bắt buộc đi với to V.' }
  ],
  13: [
    { en: 'Public transit is <b>more convenient</b> and <b>cheaper than</b> driving a private car.', vi: 'So sánh hơn: Tính từ ngắn thêm -er (cheaper), tính từ dài dùng more + adj (more convenient).' },
    { en: 'This rural village is <b>the most peaceful</b> place I have ever visited.', vi: 'So sánh nhất: the + short-est hoặc the most + tính từ dài (the most peaceful).' },
    { en: 'She speaks English <b>more fluently than</b> her older brother.', vi: 'So sánh hơn của trạng từ dài: more + trạng từ (-ly) + than.' }
  ],
  15: [
    { en: 'I bought <b>an</b> umbrella and <b>a</b> lantern. <b>The</b> lantern looks bright.', vi: 'Nhắc lần đầu dùng a/an (an trước âm nguyên âm); nhắc lại vật đã xác định dùng the.' },
    { en: '<b>The</b> sun rises in <b>the</b> east and shines over <b>the</b> Pacific Ocean.', vi: 'Dùng the trước vật thể duy nhất, phương hướng và tên đại dương, quần đảo.' },
    { en: 'Families gather to enjoy <b>breakfast</b> and listen to <b>traditional music</b>.', vi: 'Mạo từ rỗng (không dùng a/an/the) trước bữa ăn, môn thể thao và danh từ không đếm được nói chung.' }
  ],
  17: [
    { en: '<b>How often</b> do local residents participate in the spring festival?', vi: 'Từ để hỏi tần suất (How often) mở đầu câu hỏi có trợ động từ do/does.' },
    { en: 'It is a colorful parade, <b>isn\'t it</b>? You took photos, <b>didn\'t you</b>?', vi: 'Câu hỏi đuôi đối xứng: Vế đầu khẳng định thì phần đuôi phủ định theo đúng thì.' },
    { en: '<b>Let\'s</b> buy a souvenir at the market, <b>shall we</b>?', vi: 'Trường hợp đặc biệt: Câu rủ rê bắt đầu bằng Let\'s luôn dùng đuôi shall we?' }
  ],
  19: [
    { en: 'She <b>adores playing</b> <b>the</b> piano in her free time, <b>doesn\'t she</b>?', vi: 'Tổng hợp: adore + V-ing, mạo từ the trước nhạc cụ, và câu hỏi đuôi Hiện tại đơn.' },
    { en: 'Living in <b>a</b> quiet suburb is <b>more affordable than</b> living in <b>the</b> metropolis.', vi: 'Tổng hợp mạo từ a/the và so sánh hơn với tính từ dài (more affordable than).' },
    { en: '<b>Let\'s</b> review our milestone checklist together, <b>shall we</b>?', vi: 'Câu hỏi đuôi đặc biệt với Let\'s (shall we?) và I am (aren\'t I?).' }
  ],
  21: [
    { en: 'I missed the early bus, <b>so</b> I walked quickly to school.', vi: 'Câu ghép với liên từ kết hợp chỉ kết quả (, so / , but / , and / , or).' },
    { en: '<b>Although</b> it was raining heavily, the match continued on schedule.', vi: 'Câu phức nhượng bộ (Although / Even though): Không bao giờ dùng kèm but ở vế sau.' },
    { en: 'The course was intense; <b>however</b>, everyone passed with high scores.', vi: 'Trạng từ liên kết (however, therefore, moreover) đứng sau dấu chấm phẩy và trước dấu phẩy.' }
  ],
  23: [
    { en: 'You <b>should</b> rest early and <b>shouldn\'t</b> stare at screens all night.', vi: 'Lời khuyên nhẹ nhàng (should / shouldn\'t + V nguyên mẫu).' },
    { en: 'All motorbike riders <b>must</b> wear a helmet and <b>mustn\'t</b> run red lights.', vi: 'Nghĩa vụ bắt buộc (must / have to) và sự cấm đoán nghiêm ngặt (mustn\'t).' },
    { en: 'Tomorrow is Sunday, so students <b>don\'t have to</b> wear uniforms.', vi: 'Không cần thiết phải làm gì (don\'t / doesn\'t have to + V nguyên mẫu).' }
  ],
  25: [
    { en: '<b>If</b> we <b>protect</b> the river now, local wildlife <b>will thrive</b>.', vi: 'Câu điều kiện Loại 1 (có thể xảy ra): If + Hiện tại đơn, S + will + V nguyên mẫu.' },
    { en: 'You <b>will miss</b> the opportunity <b>unless</b> you <b>apply</b> today.', vi: 'Cấu trúc Unless (= If ... not): Mệnh đề ngay sau unless luôn chia ở dạng khẳng định.' },
    { en: 'What <b>will happen</b> <b>if</b> factories <b>pollute</b> the clean water supply?', vi: 'Câu hỏi điều kiện Loại 1 đặt mệnh đề kết quả (What will + V) lên trước mệnh đề if.' }
  ],
  27: [
    { en: '<b>If</b> I <b>were</b> in your shoes, I <b>would accept</b> that scholarship.', vi: 'Câu điều kiện Loại 2 khuyên nhủ (trái hiện tại): Ưu tiên dùng were cho mọi chủ ngữ.' },
    { en: '<b>If</b> he <b>won</b> the lottery, he <b>would donate</b> to a children\'s charity.', vi: 'Giả định không có thật ở hiện tại: If + Quá khứ đơn (V2/ed), S + would/could + V nguyên mẫu.' },
    { en: 'What <b>would</b> you <b>explore</b> <b>if</b> you <b>became</b> an astronaut?', vi: 'Câu hỏi giả định Loại 2 kích thích trí tưởng tượng ở hiện tại.' }
  ],
  29: [
    { en: '<b>Although</b> the exam was challenging, she succeeded <b>because</b> she practiced daily.', vi: 'Kết hợp mệnh đề nhượng bộ (Although) và mệnh đề nguyên nhân (because).' },
    { en: '<b>Unless</b> you wear a helmet, you <b>will be</b> fined under traffic rules.', vi: 'Điều kiện Loại 1 với Unless tương đương If you don\'t wear a helmet.' },
    { en: '<b>If I were you</b>, I <b>wouldn\'t stay</b> up late before tomorrow\'s test.', vi: 'Lời khuyên giả định Loại 2 đối lập hoàn toàn với điều kiện có thật Loại 1.' }
  ],
  31: [
    { en: 'Vietnamese coffee <b>is exported</b> to dozens of countries worldwide.', vi: 'Bị động Hiện tại đơn: am / is / are + V3/ed.' },
    { en: 'This ancient monument <b>was constructed</b> by local artisans in 1070.', vi: 'Bị động Quá khứ đơn: was / were + V3/ed (+ by tác nhân).' },
    { en: 'The historic temple <b>is being restored</b> carefully right now.', vi: 'Bị động Tiếp diễn: am/is/are (hoặc was/were) + being + V3/ed.' }
  ],
  33: [
    { en: 'Three solar stations <b>have just been installed</b> in our district.', vi: 'Bị động Hiện tại hoàn thành: have / has + been + V3/ed.' },
    { en: 'The competition results <b>will be announced</b> at tomorrow\'s ceremony.', vi: 'Bị động Tương lai đơn: will + be + V3/ed.' },
    { en: 'All safety rules <b>must be approved</b> and followed strictly.', vi: 'Bị động với Động từ khuyết thiếu (must, should, can, have to) + be + V3/ed.' }
  ],
  35: [
    { en: 'Nam said, "I <b>am coding</b> <b>now</b>." → Nam said he <b>was coding</b> <b>then</b>.', vi: 'Tường thuật câu kể: Đổi ngôi, lùi Hiện tại tiếp diễn về Quá khứ tiếp diễn, now → then.' },
    { en: 'She said to me, "I <b>will call</b> <b>tomorrow</b>." → She <b>told me</b> she <b>would call</b> <b>the next day</b>.', vi: 'Có tân ngữ dùng told + O; lùi will → would và đổi tomorrow → the next day.' },
    { en: 'They said, "We <b>visited</b> Hue <b>last year</b>." → They said they <b>had visited</b> Hue <b>the previous year</b>.', vi: 'Lùi Quá khứ đơn về Quá khứ hoàn thành (had + V3/ed) và đổi last year → the previous year.' }
  ],
  37: [
    { en: 'Nam asked me, "Are you ready?" → Nam asked me <b>if I was</b> ready.', vi: 'Tường thuật câu hỏi Yes/No: Dùng if / whether + S + V(lùi thì), bỏ đảo ngữ câu hỏi.' },
    { en: 'She asked me, "Where do you live?" → She asked me <b>where I lived</b>.', vi: 'Tường thuật câu hỏi Wh-: Bỏ trợ động từ do/does/did, đưa về trật tự xuôi Wh- + S + V(lùi thì).' },
    { en: 'The candidate asked <b>what time the interview would begin</b>.', vi: 'Lùi động từ khuyết thiếu (will → would, can → could) và đặt sau chủ ngữ.' }
  ],
  39: [
    { en: 'Hundreds of books <b>have been translated</b> since the project <b>was launched</b>.', vi: 'Phối hợp Bị động Hiện tại hoàn thành (mệnh đề chính) và Bị động Quá khứ đơn (sau since).' },
    { en: 'Lan <b>told me</b> that she <b>would submit</b> her exhibition report <b>the following day</b>.', vi: 'Tường thuật câu kể với told + tân ngữ, lùi thì và đổi trạng từ thời gian.' },
    { en: 'The tourist <b>asked me where I had bought</b> that handmade souvenir.', vi: 'Tường thuật câu hỏi Wh- ở Quá khứ đơn lùi về had + V3/ed theo trật tự S + V.' }
  ],
  41: [
    { en: '<b>At this time tomorrow</b>, we <b>will be flying</b> to Tokyo on a high-speed jet.', vi: 'Hành động đang diễn ra tại một thời điểm xác định cụ thể trong tương lai (will be + V-ing).' },
    { en: 'Don\'t call me at 8 PM tonight; I <b>will be presenting</b> our itinerary online.', vi: 'Sự việc đang trong quá trình diễn ra (in progress) tại mốc giờ cụ thể tối nay.' },
    { en: '<b>Will</b> commuters <b>be using</b> autonomous buses at this time next decade?', vi: 'Câu hỏi Tương lai tiếp diễn: Will + S + be + V-ing?' }
  ],
  43: [
    { en: 'She worked for ten hours straight. She <b>must be</b> exhausted right now!', vi: 'Suy luận chắc chắn khẳng định (~95% có căn cứ rõ ràng): must + V nguyên mẫu.' },
    { en: 'I am uncertain about his plan. He <b>might be</b> waiting in the library.', vi: 'Dự đoán khả năng chưa chắc chắn (~30–50%): may / might / could + V nguyên mẫu.' },
    { en: 'That man <b>can\'t be</b> Mr. Nam because Mr. Nam is in Singapore today.', vi: 'Suy luận chắc chắn phủ định (không thể nào xảy ra): dùng can\'t + V (không dùng mustn\'t).' }
  ],
  45: [
    { en: 'My grandfather <b>used to read</b> by an oil lamp during his childhood.', vi: 'Thói quen hoặc trạng thái trong quá khứ nay đã chấm dứt: used to + V nguyên mẫu.' },
    { en: '<b>Did</b> you <b>use to walk</b> barefoot in the village? No, I <b>didn\'t use to</b>.', vi: 'Phủ định và nghi vấn với trợ động từ did: đưa về dạng nguyên mẫu use to (bỏ -d).' },
    { en: 'After six months in London, she <b>is used to driving</b> on the left.', vi: 'Đã quen hoặc dần quen với việc gì ở hiện tại: be / get used to + V-ing (hoặc danh từ).' }
  ],
  47: [
    { en: 'I am really <b>looking forward to meeting</b> our exchange partners this Friday.', vi: 'Trong cụm look forward to, chữ to là giới từ nên bắt buộc theo sau bởi V-ing / Danh từ.' },
    { en: 'We have <b>run out of</b> milk, and they had to <b>put off</b> the picnic due to rain.', vi: 'Cụm động từ không tách rời (run out of: hết sạch) và ngoại cụm động từ (put off: trì hoãn).' },
    { en: 'If a word is unfamiliar, <b>look it up</b> in your dictionary right away.', vi: 'Khi tân ngữ là đại từ nhân xưng (it, them), bắt buộc đặt đại từ vào giữa cụm động từ tách được.' }
  ],
  49: [
    { en: 'At 9 AM tomorrow, our team <b>will be forecasting</b> next quarter\'s routine.', vi: 'Tương lai tiếp diễn tại mốc giờ cụ thể (At 9 AM tomorrow → will be + V-ing).' },
    { en: 'He <b>used to live</b> in a quiet town, so he isn\'t <b>used to commuting</b> in traffic.', vi: 'Đối chiếu trực tiếp used to + V (đã từng) và be used to + V-ing (quen với).' },
    { en: 'The lights are off; they <b>must have</b> left or <b>called off</b> the appointment.', vi: 'Kết hợp suy đoán logic với cụm động từ thông dụng (call off = cancel).' }
  ],
  51: [
    { en: 'My doctor advised me to <b>avoid eating</b> late, so I <b>decided to change</b> my diet.', vi: 'Phân nhóm cốt lõi: avoid / suggest / consider / deny + V-ing vs decide / manage / afford + to V.' },
    { en: 'Please <b>remember to lock</b> the front door before you leave the house.', vi: 'remember / forget + to V: Nhớ hoặc quên nhiệm vụ PHẢI làm (hành động chưa xảy ra).' },
    { en: 'I clearly <b>remember locking</b> the door earlier this morning.', vi: 'remember / forget / regret + V-ing: Nhớ hoặc tiếc việc ĐÃ làm trong quá khứ.' }
  ],
  53: [
    { en: 'She gave me <b>a little</b> useful <b>advice</b> and <b>a few</b> great <b>recipes</b>.', vi: 'Nghĩa tích cực (có một ít, đủ dùng): a little + N không đếm được; a few + N số nhiều.' },
    { en: 'There isn\'t <b>much furniture</b> or <b>luggage</b> in the hall, just <b>plenty of chairs</b>.', vi: 'Danh từ không đếm được dễ nhầm (advice, information, furniture, luggage, equipment, traffic).' },
    { en: 'Hurry up! We have very <b>little time</b> and <b>few options</b> left.', vi: 'Nghĩa phủ định (rất ít, hầu như không đủ): little + N không đếm được; few + N số nhiều.' }
  ],
  55: [
    { en: 'The exhibition opens <b>at</b> dawn <b>on</b> May 10th <b>in</b> our neighborhood.', vi: 'Quy tắc AT (giờ, dawn/midnight) · ON (thứ, ngày cụ thể, tầng nhà) · IN (tháng, năm, thế kỷ, khu vực).' },
    { en: '<b>What a</b> magnificent palace! <b>How</b> gracefully the dancers perform!', vi: 'Cảm thán số ít đếm được (What + a/an + adj + N!) đối chiếu với How + adj/adv + S + V!' },
    { en: '<b>What</b> breathtaking scenery and <b>what</b> delicious food they served!', vi: 'Danh từ không đếm được hoặc số nhiều trong câu cảm thán What: tuyệt đối không dùng a/an.' }
  ],
  57: [
    { en: 'My parents <b>let me attend</b> the camp and <b>made me promise</b> to call daily.', vi: 'Sai khiến chủ động: make / let + Tân ngữ + V nguyên mẫu (bị động của make đổi thành be made to V).' },
    { en: 'I <b>had the electrician check</b> the wires, and I <b>got the plumber to fix</b> the tap.', vi: 'Cầu khiến chủ động (nhờ người): have + Người + V nguyên mẫu vs get + Người + to V.' },
    { en: 'We <b>had our living room redecorated</b> before the spring holiday.', vi: 'Cầu khiến bị động (thuê làm cho vật): have / get + Vật + V3/ed.' }
  ],
  59: [
    { en: 'This bridge <b>was built</b> in 2018, and two metro lines <b>have been added</b> since then.', vi: 'Tổng hợp hệ thống Thì & Thể bị động từ A1 đến B1 (Quá khứ đơn đi với Hiện tại hoàn thành sau since).' },
    { en: 'If I <b>were</b> you, I <b>would ask</b> the mentor how she <b>had overcome</b> those hurdles.', vi: 'Tổng hợp Câu điều kiện Loại 2 kết hợp Câu hỏi tường thuật lùi thì.' },
    { en: 'I am <b>looking forward to having</b> my graduation portfolio <b>reviewed</b> tomorrow.', vi: 'Tổng hợp B1: look forward to + V-ing kết hợp cấu trúc cầu khiến bị động have + sth + V3/ed.' }
  ]
};

/* ==========================================================================
 * 4. 240 S1-S4 Odd-Day sentenceBuild Vietnamese Prompts (100% Coverage)
 * ========================================================================== */

const S1_S4_BUILD_VI_BY_QID = {
  q_f425f762: 'Bây giờ cô ấy đang làm đồ thủ công.',
  q_3567a0b2: 'Chúng tôi thường chơi cờ vua cùng nhau.',
  q_42cca76a: 'Nhìn kìa! Họ đang chăn trâu.',
  q_c510c9a6: 'Cuộc sống ở vùng nông thôn thật yên bình.',
  q_e25b8126: 'Bạn có muốn giao lưu kết bạn ở đây không?',
  q_1767edbc: 'Ngay lúc này anh ấy đang gấp giấy origami.',
  q_9e9c1931: 'Hôm nay những người nông dân đang bốc vác lúa.',
  q_fbb3d566: 'Trong lúc cô ấy đang nấu ăn thì điện thoại reo.',
  q_cb0f6fe4: 'Họ đang chơi đùa thì trời bắt đầu đổ mưa.',
  q_eb75aae6: 'Anh ấy đang đọc sách khi tôi gọi điện.',
  q_cd8c5ca1: 'Lúc 6 giờ chiều hôm qua bạn đang làm gì?',
  q_797b6e8a: 'Cô ấy đã ngủ thiếp đi trong lúc đang học bài.',
  q_90755be7: 'Chúng tôi đang ăn tối thì bị mất điện.',
  q_3f8cdd51: 'Sáng nay tôi đã không nghe thấy tiếng chuông báo thức.',
  q_099bc5aa: 'Tôi hứa tôi sẽ học tập chăm chỉ hơn.',
  q_17e295aa: 'Họ dự định sẽ tái chế các vật dụng bằng nhựa.',
  q_3b41939c: 'Tôi nghĩ một ngày nào đó robot sẽ thay thế con người.',
  q_fa3ee1a2: 'Cô ấy dự định sẽ tham gia câu lạc bộ khoa học.',
  q_0aeab6e8: 'Bạn sẽ giúp tôi thực hiện dự án này chứ?',
  q_b1e14d5f: 'Chúng tôi sẽ không sử dụng túi nilon nữa.',
  q_2c908241: 'Nhìn kìa! Trời sắp sửa mưa rồi.',
  q_51322455: 'Bạn đã sống ở đây được bao lâu rồi?',
  q_811b3822: 'Trước đây tôi chưa từng thấy hình ảnh 3D hologram nào.',
  q_8a7449c4: 'Cô ấy đã nộp bản báo cáo của mình rồi.',
  q_4c0d3489: 'Bạn đã từng thử công nghệ thực tế ảo bao giờ chưa?',
  q_24fcb09d: 'Anh ấy vẫn chưa hoàn thành xong dự án của mình.',
  q_c9755276: 'Chúng tôi đã sinh sống ở đây từ năm 2019.',
  q_00b12bf2: 'Họ vừa mới đến viện bảo tàng.',
  q_d667382e: 'Tôi đã sống ở đây kể từ năm 2020.',
  q_c2948dac: 'Lúc 8 giờ tối hôm qua bạn đang làm gì?',
  q_67de644c: 'Cô ấy dự định sẽ mua một chiếc ô tô mới.',
  q_0c988e2a: 'Anh ấy thường chơi bóng đá vào các ngày Chủ nhật.',
  q_22a0d170: 'Nhìn kìa! Xe buýt đang tới.',
  q_f31cd9e8: 'Tôi đã học tiếng Anh được ba năm rồi.',
  q_3bf82228: 'Cô ấy dự định sẽ gia nhập câu lạc bộ.',
  q_fccb0604: 'Trong lúc tôi đang đọc sách thì điện thoại đổ chuông.',
  q_a7ea5d06: 'Anh ấy chưa bao giờ thử trải nghiệm thực tế ảo.',
  q_42792012: 'Bạn có thường học tiếng Anh mỗi ngày không?',
  q_8ac169ce: 'Tôi sẽ không quên bài học ngày hôm nay.',
  q_c4151b6a: 'Cô ấy đã bắt đầu học đàn piano từ 2 năm trước.',
  q_75dc0757: 'Tôi thích đọc sách vào thời gian rảnh rỗi.',
  q_bb6a6eb4: 'Cô ấy rất ghét lắp ráp mô hình vì việc đó nhàm chán.',
  q_3c6c47c4: 'Chúng tôi không ngại giúp bạn làm bài tập về nhà.',
  q_27c47b65: 'Bạn có mê xem các bộ phim truyền hình dài tập không?',
  q_d88edb08: 'Tôi muốn uống một chút nước cam.',
  q_b6557778: 'Anh ấy cực kỳ thích đi chơi cùng những người bạn thân nhất.',
  q_8356e69f: 'Em trai tôi bị nghiện mạng xã hội.',
  q_c0e7d62e: 'Nhịp sống thành thị nhộn nhịp hơn cuộc sống ở nông thôn.',
  q_8617202d: 'Đây là cuốn sách thú vị nhất mà tôi từng đọc.',
  q_2bd9c509: 'Chị gái tôi lái xe cẩn thận hơn tôi.',
  q_96088412: 'Cậu ấy là học sinh giỏi nhất trong trường của chúng tôi.',
  q_5e8af9b5: 'Các vùng nông thôn yên bình hơn các khu vực đô thị.',
  q_c9909e2b: 'Cô ấy nói tiếng Anh trôi chảy hơn anh trai mình.',
  q_e1c44055: 'Ngọn núi nào cao nhất trên thế giới?',
  q_66dbe598: 'Tôi đã nhìn thấy một chú chó ở trong công viên.',
  q_692686c5: 'Mặt Trời mọc ở đằng đông.',
  q_1201fb82: 'Ông ấy là một người đàn ông trung thực.',
  q_3c325028: 'Họ chơi bóng đá sau giờ học mỗi ngày.',
  q_713629c9: 'Chúng tôi có phong tục thờ cúng tổ tiên.',
  q_f877aa51: 'Thái Bình Dương vô cùng rộng lớn.',
  q_186bae67: 'Tôi đã đợi cô ấy suốt một tiếng đồng hồ.',
  q_7815c0bd: 'Bạn có thường xuyên về thăm ông bà của mình không?',
  q_b3723a88: 'Bạn là học sinh, phải không?',
  q_7331cde3: 'Chúng mình cùng ra ngoài ăn tối nhé, được không?',
  q_72d96b50: 'Cô ấy không thích chó, phải không?',
  q_473c5138: 'Tôi đến muộn rồi, phải không?',
  q_3a24baf0: 'Mỗi ngày bạn uống bao nhiêu nước?',
  q_1297b14d: 'Đừng mở cửa sổ ra nhé, được không?',
  q_654a3f43: 'Tôi cực kỳ yêu thích việc nghe nhạc.',
  q_d13f2bf4: 'Cuộc sống thành phố ồn ào hơn cuộc sống thôn quê.',
  q_2f92d001: 'Đây là bông hoa đẹp nhất.',
  q_f1862863: 'Mặt Trời mọc ở hướng đông.',
  q_d293ee8b: 'Bạn đi bơi bao lâu một lần?',
  q_37480e78: 'Bạn là bác sĩ, có đúng không?',
  q_e8771999: 'Chúng ta cùng chơi cờ vua nhé, được không?',
  q_81c780bc: 'Cô ấy là một học sinh xuất sắc.',
  q_acaa4158: 'Anh ấy lái xe cẩn thận hơn tôi.',
  q_98693e50: 'Tôi muốn uống sữa.',
  q_5e995756: 'Họ rất ghét việc phải thức dậy sớm.',
  q_0a322cef: 'Anh ấy không thích mèo, đúng không?',
  q_0bc0240b: 'Tôi đã thấm mệt, vì vậy tôi đi ngủ.',
  q_3fc766b3: 'Mặc dù trời mưa, chúng tôi vẫn chơi bóng đá.',
  q_332ca13d: 'Cô ấy đã khóc bởi vì làm mất tiền.',
  q_672ed6f2: 'Tôi thích chó, nhưng tôi không thích mèo.',
  q_8715fc5e: 'Bạn có thể uống trà hoặc cà phê.',
  q_9d75c697: 'Bởi vì trời đã muộn, tôi đã chạy về nhà.',
  q_31d0dacc: 'Ông ấy nghèo, nhưng ông ấy sống hạnh phúc.',
  q_f7079571: 'Bạn nên uống thật nhiều nước.',
  q_a30e11b6: 'Chúng tôi phải mặc đồng phục khi đến trường.',
  q_06c9d8b6: 'Bạn tuyệt đối không được hút thuốc trong căn phòng này.',
  q_07733a63: 'Tối nay cô ấy không cần phải nấu ăn.',
  q_d60980d2: 'Cậu ấy không nên chơi trò chơi điện tử suốt cả ngày.',
  q_d3c93de9: 'Bây giờ tôi phải hoàn thành bài tập về nhà.',
  q_9bde1db9: 'Họ không cần phải đến nếu đang bận.',
  q_9625df54: 'Nếu trời mưa, tôi sẽ ở nhà.',
  q_7c5e3a53: 'Trừ khi bạn chịu học tập, nếu không bạn sẽ trượt.',
  q_f33e6b1f: 'Nếu cô ấy gọi điện, tôi sẽ báo cho cô ấy biết.',
  q_649c4bb1: 'Chúng tôi sẽ đi dạo chơi nếu thời tiết đẹp.',
  q_2464c10b: 'Nếu không khẩn trương lên, anh ấy sẽ lỡ chuyến xe buýt.',
  q_a9e7f3d7: 'Bạn sẽ làm gì nếu bị trễ giờ?',
  q_cf8c3884: 'Tôi sẽ giúp đỡ bạn nếu bạn cần đến tôi.',
  q_4689ef13: 'Nếu có tiền, tôi sẽ đi du lịch.',
  q_dab16a3a: 'Nếu tôi là bạn, tôi sẽ học hành chăm chỉ hơn.',
  q_48ffb887: 'Bạn sẽ làm gì nếu bạn là một chú chim?',
  q_bfa34444: 'Nếu biết được sự thật, hẳn cô ấy sẽ buồn lắm.',
  q_96825391: 'Tôi sẽ mua một chiếc xe hơi nếu tôi giàu có.',
  q_56199306: 'Nếu không hút thuốc, anh ấy sẽ khỏe mạnh hơn.',
  q_411635c4: 'Chúng tôi sẽ đi cắm trại nếu hiện giờ trời không mưa.',
  q_1f482cea: 'Tôi thấy mệt, nên tôi đã đi ngủ.',
  q_46a1020f: 'Mặc dù trời lạnh, anh ấy vẫn đi bơi.',
  q_2e98156d: 'Bạn nên lắng nghe giáo viên của mình.',
  q_aa046c24: 'Chúng tôi phải hoàn thành dự án ngay hôm nay.',
  q_ab417768: 'Nếu trời mưa, chúng tôi sẽ ở lại nhà.',
  q_c6afd9e4: 'Trừ khi bạn học bài, nếu không bạn sẽ trượt kỳ thi.',
  q_77587786: 'Nếu tôi là bạn, tôi sẽ mua món đồ đó.',
  q_6a825c7a: 'Bạn sẽ làm gì nếu bạn trở nên giàu có?',
  q_d3829c5f: 'Tuy nghèo nhưng anh ấy luôn vui vẻ hạnh phúc.',
  q_461b1576: 'Bạn bị cấm hút thuốc ở trong bệnh viện.',
  q_2f2afbd7: 'Nếu cô ấy đến, tôi sẽ rất vui.',
  q_3e6a6109: 'Nếu có thời gian, tôi sẽ đọc sách.',
  q_e1c86d31: 'Cây cầu này đã được xây dựng cách đây mười năm.',
  q_a0944896: 'Tiếng Anh được sử dụng trên khắp toàn thế giới.',
  q_64351072: 'Ngay lúc này phòng học đang được dọn vệ sinh.',
  q_0688db4a: 'Những chiếc bình này được chế tác bởi các nghệ nhân lành nghề.',
  q_3c73a9cd: 'Cà phê Việt Nam được xuất khẩu sang nhiều quốc gia.',
  q_79f49fe5: 'Di tích lịch sử này đã được xây dựng vào khi nào?',
  q_76c7dc58: 'Xe ô tô của chúng tôi đang được rửa thì trời đổ mưa.',
  q_3c3be71e: 'Bản báo cáo sẽ được hoàn tất vào ngày mai.',
  q_47128681: 'Luật lệ giao thông phải được tuân thủ nghiêm ngặt.',
  q_d99c4be3: 'Chiếc xe đạp của tôi vừa mới được sửa xong.',
  q_d94a9c25: 'Loại thuốc này nên được bảo quản ở nơi thoáng mát.',
  q_a14df14c: 'Thiệp mời đã được gửi đi hết chưa?',
  q_927c3488: 'Một cây cầu mới sắp được xây dựng tại đây.',
  q_2fe97985: 'Túi nhựa nên bị cấm sử dụng tại các siêu thị.',
  q_a6ad2230: 'Cô ấy nói rằng cô ấy thích học tiếng Anh.',
  q_284e56e8: 'Anh ấy bảo tôi rằng lúc đó anh ấy đang bận.',
  q_8e62b0a4: 'Họ nói rằng họ sẽ tới nơi vào ngày hôm sau.',
  q_781bc984: 'Lan nói rằng cô ấy biết chơi đàn piano.',
  q_55458f73: 'Anh ấy bảo chúng tôi rằng anh ấy phải rời đi sớm.',
  q_96b256a8: 'Cô ấy nói rằng lúc ấy cô đang đọc cuốn sách đó.',
  q_222091bd: 'Bố tôi kể rằng trước đây bố đã từng đến thăm Huế.',
  q_d6f241fd: 'Cô ấy hỏi tôi liệu tôi có thích uống cà phê không.',
  q_0ee18d24: 'Anh ấy hỏi tôi rằng tôi sống ở đâu.',
  q_3f42d4a6: 'Họ hỏi xem bộ phim bắt đầu lúc mấy giờ.',
  q_4a052de6: 'Mẹ hỏi liệu tôi đã làm xong bài tập về nhà chưa.',
  q_4dc63af2: 'Cô ấy muốn biết tại sao anh ấy lại đến muộn.',
  q_3c19b1f0: 'Anh ấy hỏi liệu tôi có thể giúp anh ấy được không.',
  q_28599f21: 'Giáo viên hỏi xem tôi bao nhiêu tuổi.',
  q_132ae189: 'Ngôi chùa này đã được xây dựng từ hai thế kỷ trước.',
  q_544cb764: 'Hiện tại căn phòng đang được sơn lại.',
  q_262d29d5: 'Tất cả bài tập phải được nộp đúng thời hạn.',
  q_2d14421d: 'Kết quả sẽ được công bố vào tuần tới.',
  q_2899a735: 'Hai bệnh viện mới đã được xây dựng tại đây.',
  q_e7757b69: 'Cô ấy kể với tôi rằng cô ấy đang theo học tiếng Pháp.',
  q_352fbb90: 'Anh ấy nói sẽ ghé thăm chúng tôi vào ngày hôm sau.',
  q_02c113c6: 'Họ hỏi tôi có thích ăn đồ cay hay không.',
  q_d878d77b: 'Cô ấy hỏi tôi đã mua chiếc túi đó ở đâu.',
  q_a4ed17fb: 'Anh ấy muốn biết lúc đó là mấy giờ.',
  q_0ce970e7: 'Cà phê được trồng nhiều ở vùng Tây Nguyên.',
  q_b89b205c: 'Cô ấy hỏi liệu tôi có thể giao tiếp bằng tiếng Anh không.',
  q_8eef33f2: 'Vào 8 giờ tối nay, tôi sẽ đang ngồi học bài.',
  q_01af9060: 'Vào giờ này ngày mai bạn sẽ đang làm gì?',
  q_eb980d4b: 'Giờ này tuần tới chúng tôi sẽ đang bay tới Tokyo.',
  q_6ea6bf37: 'Trưa ngày mai cô ấy sẽ không đang làm việc.',
  q_8fbae5af: 'Khi chúng ta đến nơi thì họ sẽ đang dùng bữa tối.',
  q_30a5dea9: 'Anh ấy sẽ đang đợi bạn ở ngay cổng vào.',
  q_0753d76a: 'Tối nay bạn có định đang dùng máy tính xách tay không?',
  q_0d130cbc: 'Chiều nay trời có lẽ sẽ mưa to.',
  q_8007b865: 'Chắc hẳn cô ấy đang mệt sau chuyến bay dài.',
  q_471a5772: 'Điều đó không thể nào là sự thật! Chắc bạn đang đùa.',
  q_df33b8ea: 'Có thể cậu ấy đang đợi ở trong thư viện trường.',
  q_41bb66e6: 'Con người có thể sẽ sinh sống trên Sao Hỏa trong tương lai.',
  q_d15a05c1: 'Họ có thể sẽ không đồng tình với kế hoạch mới của chúng ta.',
  q_515599a6: 'Chiếc áo khoác này chắc chắn thuộc về anh trai của bạn.',
  q_bcdc379d: 'Trước đây tôi từng thả diều trên cánh đồng.',
  q_5e94001c: 'Cô ấy đã quen với việc thức dậy sớm.',
  q_4d5097c9: 'Trước kia cậu ấy không hề thích ăn rau.',
  q_99985099: 'Có phải trước đây bạn từng sống ở Huế không?',
  q_96321144: 'Chúng tôi đã nhanh chóng thích nghi với thời tiết giá lạnh.',
  q_86708e49: 'Trước kia từng có một cây đa cổ thụ ở nơi này.',
  q_e1ed412a: 'Bạn đã quen với việc nói tiếng Anh hằng ngày chưa?',
  q_d66243f4: 'Vui lòng tắt hết đèn trước khi rời đi.',
  q_26f237c7: 'Tôi đang rất mong chờ kỳ nghỉ hè của chúng tôi.',
  q_f69d6d36: 'Cô ấy trông nom em trai mình vào mỗi buổi tối.',
  q_01d398f8: 'Chúng tôi đã dùng hết sạch sữa và bánh mì.',
  q_f67a3f9e: 'Sáng nay máy bay đã cất cánh đúng giờ.',
  q_a1a73e4a: 'Anh ấy không bao giờ bỏ cuộc khi đối mặt với khó khăn.',
  q_eddc25dc: 'Bạn có thể tra các từ mới ở trong từ điển.',
  q_905336bf: 'Vào giờ này ngày mai, chúng tôi sẽ đang trên chuyến bay.',
  q_34337d65: 'Vào lúc 9 giờ tối nay bạn sẽ đang làm gì?',
  q_c668c2c2: 'Chắc hẳn cô ấy rất vui mừng với kết quả thi của mình.',
  q_456b5156: 'Cậu bé đó không thể là Nam được vì Nam cao hơn.',
  q_f95032f6: 'Tối nay trời có thể mưa đấy, nên hãy mang theo ô.',
  q_c59588ff: 'Ông tôi trước đây từng sống ở một ngôi làng nhỏ.',
  q_9a0b31d2: 'Tôi đã quen với việc ngồi học trong thư viện.',
  q_3e9610f7: 'Trước đây anh ấy không quen ăn đồ cay.',
  q_8d13edd5: 'Chúng tôi rất mong sớm được gặp bạn.',
  q_8a81aa9c: 'Làm ơn vặn nhỏ đài radio xuống một chút.',
  q_95ffaca7: 'Họ đã hoãn chuyến đi lại vì cơn bão.',
  q_b7e7d6be: 'Sáng nay nhà chúng tôi đã hết sạch cà phê.',
  q_c5c2ba58: 'Anh ấy đề xuất đi đến bảo tàng bằng xe buýt.',
  q_3d9f2a18: 'Cô ấy đã quyết định đi du học vào năm tới.',
  q_6012d9fd: 'Bạn nên hạn chế ăn quá nhiều đồ ăn nhanh.',
  q_4e780aaa: 'Làm ơn hãy nhớ khóa cửa thật cẩn thận.',
  q_51081c40: 'Chúng tôi đã xoay xở hoàn thành kịp dự án đúng hạn.',
  q_93e9776c: 'Bạn có phiền mở giúp tôi cánh cửa sổ được không?',
  q_37e711e8: 'Tôi sẽ không bao giờ quên lần gặp cô ấy ở Huế.',
  q_4ff43c97: 'Cô ấy đã cho tôi vài lời khuyên bổ ích.',
  q_f6407f0a: 'Chúng ta chỉ còn lại một chút thời gian thôi.',
  q_1606a8ae: 'Có một vài quả táo ở trên bàn.',
  q_6143b12b: 'Bạn đã tìm thấy bao nhiêu thông tin trên mạng?',
  q_eda00a51: 'Chị gái của bạn có thể nói được bao nhiêu thứ tiếng?',
  q_d0c2b779: 'Không có nhiều đồ nội thất trong căn phòng này.',
  q_c799ac6e: 'Bạn có muốn thêm một chút sữa vào cà phê không?',
  q_c3cdd5b6: 'Hôm nay quả là một ngày đẹp trời biết bao!',
  q_49e2bbd2: 'Chiếc ô tô điện kia chạy nhanh làm sao!',
  q_0ff7ad6e: 'Những chiếc bánh cô ấy nướng thơm ngon biết mấy!',
  q_81963a49: 'Cuộc họp diễn ra vào lúc 9 giờ sáng thứ Hai.',
  q_fab72d0e: 'Chúng tôi sinh sống ở trên tầng ba.',
  q_5b0d5c82: 'Bạn thật tử tế biết bao khi đã giúp đỡ tôi!',
  q_177e0742: 'Câu chuyện anh ấy kể cho chúng tôi thú vị làm sao!',
  q_d0f753be: 'Hôm qua tôi đã đi cắt tóc.',
  q_e7837ed3: 'Bộ phim buồn đã khiến cô ấy bật khóc.',
  q_68d0d4cb: 'Bố mẹ đã cho phép tôi đi xem buổi hòa nhạc.',
  q_07f5b311: 'Cô ấy đã nhờ anh trai sửa chiếc xe đạp của mình.',
  q_aedf5acb: 'Chúng tôi đã thuê thợ sửa lại mái nhà sau trận bão.',
  q_9e8e89a9: 'Anh ấy đã nhờ thợ máy kiểm tra động cơ xe.',
  q_3d9d0adb: 'Họ bị buộc phải dọn dẹp sạch phòng học.',
  q_31b93f90: 'Chúng tôi đã học tiếng Anh được năm năm rồi.',
  q_f7efc89d: 'Khi tôi đang đi bộ về nhà thì trời bắt đầu đổ mưa.',
  q_c75e7b66: 'Nếu tôi là bạn, tôi sẽ học tập chăm chỉ hơn.',
  q_d4a7d495: 'Cà phê Việt Nam được xuất khẩu đi khắp thế giới.',
  q_649ddc0c: 'Cô ấy hỏi tôi đang sinh sống ở đâu.',
  q_8c1ed662: 'Vào 8 giờ tối mai, tôi sẽ đang ngồi học.',
  q_ac51d65f: 'Cô ấy đã quen với việc dậy sớm mỗi ngày.',
  q_b5253531: 'Chúng tôi đang rất háo hức mong chờ kỳ nghỉ hè.',
  q_75f2b55d: 'Cậu ấy gợi ý đạp xe đi ra công viên.',
  q_60d49984: 'Cô ấy đã dành cho tôi một vài lời khuyên hữu ích.',
  q_14e4b073: 'Cuốn sách bạn đang đọc mới thú vị làm sao!',
  q_9a683b39: 'Chiều hôm qua tôi đã mang máy tính xách tay đi sửa.'
};

/* ==========================================================================
 * 5. Scannable <= 140w Odd Grammar Formula Tables & <= 90w Even Cheat-Sheets
 * ========================================================================== */

const S1_S4_ODD_GRAMMAR_TABLES = {
  1: `<div class="eng-formula-box formula"><strong class="eng-formula-title">1. Bảng đối chiếu Hiện tại đơn & Hiện tại tiếp diễn</strong><table class="gram-table"><thead><tr><th>Thể</th><th>Hiện tại đơn (Thói quen / Sự thật)</th><th>Hiện tại tiếp diễn (Đang diễn ra)</th></tr></thead><tbody><tr><td><b>(+)</b></td><td><code>S + am/is/are</code> | <code>S + V(s/es)</code></td><td><code>S + am/is/are + V-ing</code></td></tr><tr><td><b>(-)</b></td><td><code>S + am/is/are + not</code> | <code>don't/doesn't + V</code></td><td><code>S + am/is/are + not + V-ing</code></td></tr><tr><td><b>(?)</b></td><td><code>(Wh-) + Am/Is/Are + S?</code> | <code>Do/Does + S + V?</code></td><td><code>(Wh-) + Am/Is/Are + S + V-ing?</code></td></tr></tbody></table><ul><li><b>Dấu hiệu:</b> Đơn (<i>every day, usually, often</i>; thêm <i>-es</i> sau <i>-o, -s, -z, -ch, -x, -sh</i>) · Tiếp diễn (<i>now, right now, at the moment, Look!, Listen!</i>).</li><li><b>Động từ trạng thái (Stative Verbs):</b> Không chia <code>V-ing</code> với <i>know, like, love, want, need, understand, believe</i>.</li></ul></div>`,
  3: `<div class="eng-formula-box formula"><strong class="eng-formula-title">1. Bảng công thức Quá khứ đơn & Quá khứ tiếp diễn</strong><table class="gram-table"><thead><tr><th>Thể</th><th>Quá khứ đơn (Đã kết thúc)</th><th>Quá khứ tiếp diễn (Đang xảy ra tại mốc QK)</th></tr></thead><tbody><tr><td><b>(+)</b></td><td><code>S + was/were</code> | <code>S + V2/ed</code></td><td><code>S + was/were + V-ing</code></td></tr><tr><td><b>(-)</b></td><td><code>S + wasn't/weren't</code> | <code>didn't + V</code></td><td><code>S + wasn't/weren't + V-ing</code></td></tr><tr><td><b>(?)</b></td><td><code>Was/Were + S?</code> | <code>Did + S + V?</code></td><td><code>(Wh-) + Was/Were + S + V-ing?</code></td></tr></tbody></table><ul><li><b>Hành động cắt ngang:</b> Đang diễn ra dùng <code>was/were + V-ing</code> (đi sau <i>while</i>); cắt ngang dùng <code>V2/ed</code> (đi sau <i>when</i>).</li><li><b>Hai hành động song song:</b> <code>While + S1 + was/were + V-ing, S2 + was/were + V-ing</code>.</li></ul></div>`,
  5: `<div class="eng-formula-box formula"><strong class="eng-formula-title">Phân biệt Tương lai đơn (Will) & Tương lai gần (Be going to)</strong><table class="gram-table"><thead><tr><th>Tiêu chí</th><th>Will + V nguyên mẫu</th><th>Am/Is/Are going to + V</th></tr></thead><tbody><tr><td><b>(+) / (-)</b></td><td><code>S + will / won't + V</code></td><td><code>S + am/is/are (not) going to + V</code></td></tr><tr><td><b>(?)</b></td><td><code>(Wh-) + Will + S + V?</code></td><td><code>(Wh-) + Am/Is/Are + S + going to + V?</code></td></tr><tr><td><b>Cách dùng</b></td><td>Quyết định bộc phát lúc nói, lời hứa (<i>promise</i>), dự đoán cảm tính (<i>think, believe</i>).</td><td>Kế hoạch đã chuẩn bị từ trước; dự đoán có bằng chứng trực quan rõ ràng.</td></tr></tbody></table></div>`,
  7: `<div class="eng-formula-box formula"><strong class="eng-formula-title">Thì Hiện tại hoàn thành (Present Perfect)</strong><table class="gram-table"><thead><tr><th>Thể</th><th>Công thức chuẩn</th></tr></thead><tbody><tr><td><b>(+)</b></td><td><code>I/We/You/They + have + V3/ed</code> · <code>He/She/It + has + V3/ed</code></td></tr><tr><td><b>(-)</b></td><td><code>S + haven't / hasn't + V3/ed</code></td></tr><tr><td><b>(?)</b></td><td><code>(Wh-) + Have / Has + S + V3/ed?</code></td></tr></tbody></table><ul><li><b>Since + mốc thời gian</b> (<i>since 2019, since last Tet</i>) vs <b>For + khoảng thời gian</b> (<i>for 3 years</i>).</li><li><b>Vị trí trạng từ:</b> <i>just, already, ever, never</i> đứng trước <code>V3/ed</code>; <i>yet</i> đứng cuối câu <code>(-)</code> và <code>(?)</code>.</li></ul></div>`,
  9: `<div class="eng-formula-box formula"><strong class="eng-formula-title">Ma trận 6 Thì Cốt lõi Chặng 1 (A1)</strong><table class="gram-table"><thead><tr><th>Nhóm thì</th><th>Đơn / Cốt lõi</th><th>Tiếp diễn / Mở rộng</th></tr></thead><tbody><tr><td><b>Hiện tại</b></td><td><code>V(s/es)</code>: thói quen, lịch trình, stative verbs</td><td><code>am/is/are + V-ing</code> (<i>now, Look!</i>) · <code>have/has + V3</code> (<i>since, for, yet</i>)</td></tr><tr><td><b>Quá khứ</b></td><td><code>V2/ed</code>: hoàn tất (<i>yesterday, ago</i>), cắt ngang</td><td><code>was/were + V-ing</code>: tại mốc giờ QK, nền đang diễn ra (<i>while</i>)</td></tr><tr><td><b>Tương lai</b></td><td><code>will + V</code>: bộc phát, lời hứa, <i>I think</i></td><td><code>be going to + V</code>: kế hoạch có sẵn, bằng chứng rõ</td></tr></tbody></table></div>`,
  13: `<div class="eng-formula-box formula"><strong class="eng-formula-title">So sánh hơn & So sánh nhất (Tính từ / Trạng từ)</strong><table class="gram-table"><thead><tr><th>Loại từ</th><th>So sánh hơn (+ than)</th><th>So sánh nhất (the ...)</th></tr></thead><tbody><tr><td><b>Ngắn (1 âm tiết, -y)</b></td><td><code>adj/adv-er + than</code> (<i>faster, noisier</i>)</td><td><code>the + adj/adv-est</code> (<i>the largest, the hottest</i>)</td></tr><tr><td><b>Dài (>= 2 âm tiết)</b></td><td><code>more + adj/adv + than</code> (<i>more peaceful</i>)</td><td><code>the most + adj/adv</code> (<i>the most convenient</i>)</td></tr></tbody></table><ul><li><b>Bất quy tắc:</b> <i>good/well → better → the best</i> · <i>bad/badly → worse → the worst</i> · <i>far → farther/further → the farthest/furthest</i>.</li></ul></div>`,
  15: `<div class="eng-formula-box formula"><strong class="eng-formula-title">Quy tắc 4 Mạo từ: A · An · The · Rỗng (Ø)</strong><table class="gram-table"><thead><tr><th>Mạo từ</th><th>Phạm vi áp dụng cốt lõi</th></tr></thead><tbody><tr><td><b>a / an</b></td><td>Danh từ đếm được số ít nhắc lần đầu: <code>a</code> + âm phụ âm (<i>a house, a uniform</i>); <code>an</code> + âm nguyên âm / h câm (<i>an apple, an hour</i>).</td></tr><tr><td><b>the</b></td><td>Vật đã xác định, duy nhất (<i>the sun, the Earth</i>), đại dương/sông/quần đảo (<i>the Pacific</i>), nhạc cụ, so sánh nhất (<i>the best</i>).</td></tr><tr><td><b>Rỗng (Ø)</b></td><td>Danh từ số nhiều/không đếm được chỉ chung, bữa ăn, môn thể thao, quốc gia/hồ đơn lẻ (<i>Vietnam, Hoan Kiem Lake</i>).</td></tr></tbody></table></div>`,
  17: `<div class="eng-formula-box formula"><strong class="eng-formula-title">Từ để hỏi Wh- & Quy tắc Câu hỏi đuôi (Tag Questions)</strong><ul><li><b>Từ để hỏi trọng tâm:</b> <i>Who</i> (người), <i>What/Which</i> (vật/lựa chọn), <i>How often</i> (tần suất), <i>How long</i> (bao lâu), <i>How far</i> (khoảng cách), <i>How much/many</i> (lượng).</li><li><b>Nguyên tắc đối xứng Hỏi đuôi:</b> Vế đầu khẳng định <code>(+)</code> → đuôi phủ định viết tắt <code>(-)</code> và ngược lại, dùng đại từ nhân xưng cùng thì (<i>You like..., don't you? / She didn't..., did she?</i>).</li><li><b>3 Ngoại lệ bắt buộc nhớ:</b> <code>I am ..., aren't I?</code> · <code>Let's + V, shall we?</code> · Câu mệnh lệnh <code>(Don't) + V, will you?</code></li></ul></div>`,
  19: `<div class="eng-formula-box formula"><strong class="eng-formula-title">Tổng hợp Chặng 2 Phần 1: Sở thích, So sánh, Mạo từ & Hỏi đuôi</strong><ul><li><b>Sở thích:</b> <code>adore, fancy, enjoy, detest, don't mind + V-ing</code> · <code>keen on / fond of / addicted to + V-ing</code> · <code>would like/love/prefer + to V</code>.</li><li><b>So sánh:</b> Ngắn <code>-er / the -est</code> · Dài <code>more / the most</code> · Bất quy tắc <code>better/best, worse/worst</code>.</li><li><b>Mạo từ:</b> <code>an</code> trước âm nguyên âm (<i>an honest person</i>); <code>the</code> trước vật duy nhất, nhạc cụ, so sánh nhất; <code>Ø</code> trước thể thao, tên thành phố/hồ.</li><li><b>Câu hỏi đuôi:</b> Trái dấu cùng trợ động từ; nhớ <code>Let's → shall we</code>, <code>I am → aren't I</code>.</li></ul></div>`,
  29: `<div class="eng-formula-box formula"><strong class="eng-formula-title">Tổng ôn Hoàn thành A2: Liên từ, Khuyết thiếu & Điều kiện 1–2</strong><ul><li><b>Liên từ:</b> <code>Although + S + V, S + V</code> (không đi kèm <i>but</i>) · <code>because</code> (lý do) vs <code>, so</code> (kết quả).</li><li><b>Khuyết thiếu:</b> <code>should</code> (khuyên) · <code>must / have to</code> (bắt buộc) · <code>mustn't</code> (cấm) vs <code>don't have to</code> (không cần thiết).</li><li><b>Điều kiện Loại 1 (có thể xảy ra):</b> <code>If + S + V(s/es), S + will + V</code> · <code>Unless = If ... not</code>.</li><li><b>Điều kiện Loại 2 (trái hiện tại):</b> <code>If + S + V2/ed (were), S + would/could + V</code>.</li></ul></div>`,
  31: `<div class="eng-formula-box formula"><strong class="eng-formula-title">Thể bị động (Passive Voice): Hiện tại & Quá khứ</strong><table class="gram-table"><thead><tr><th>Thì</th><th>Công thức Bị động: S + be + V3/ed (+ by O)</th></tr></thead><tbody><tr><td><b>Hiện tại đơn</b></td><td><code>S + am / is / are + V3/ed</code></td></tr><tr><td><b>Quá khứ đơn</b></td><td><code>S + was / were + V3/ed</code></td></tr><tr><td><b>Hiện tại tiếp diễn</b></td><td><code>S + am / is / are + being + V3/ed</code></td></tr><tr><td><b>Quá khứ tiếp diễn</b></td><td><code>S + was / were + being + V3/ed</code></td></tr></tbody></table><ul><li><b>Thứ tự cuối câu:</b> <code>Nơi chốn + by Tác nhân + Thời gian</code> (lược bỏ <i>by people / someone / them</i>).</li></ul></div>`,
  33: `<div class="eng-formula-box formula"><strong class="eng-formula-title">Thể bị động: Hoàn thành, Tương lai & Modal Verbs</strong><table class="gram-table"><thead><tr><th>Cấu trúc</th><th>Công thức Bị động chuẩn</th></tr></thead><tbody><tr><td><b>Hiện tại hoàn thành</b></td><td><code>S + have / has + been + V3/ed</code></td></tr><tr><td><b>Tương lai đơn / gần</b></td><td><code>S + will + be + V3/ed</code> · <code>am/is/are going to + be + V3/ed</code></td></tr><tr><td><b>Modal Verbs</b></td><td><code>S + must / should / can / have to + be + V3/ed</code></td></tr></tbody></table><ul><li><b>Mẹo kiểm tra:</b> Chủ ngữ là vật nhận tác động → luôn phải có đủ cặp <code>be/been + V3/ed</code>.</li></ul></div>`,
  35: `<div class="eng-formula-box formula"><strong class="eng-formula-title">Câu tường thuật Dạng Câu kể (Reported Statements)</strong><ul><li><b>Khung dẫn:</b> <code>S + said (that) + S + V(lùi thì)</code> hoặc <code>S + told + Tân ngữ + (that) + S + V(lùi thì)</code> (không dùng <i>said me</i>).</li><li><b>Quy tắc lùi 1 bậc thì:</b> Hiện tại đơn → Quá khứ đơn · Hiện tại tiếp diễn → Quá khứ tiếp diễn · Quá khứ đơn / Hiện tại hoàn thành → <code>had + V3/ed</code> · <code>will/can/must → would/could/had to</code>.</li><li><b>Đổi trạng từ:</b> <i>now → then · today → that day · tomorrow → the next/following day · yesterday → the day before · here → there · this → that</i>.</li></ul></div>`,
  37: `<div class="eng-formula-box formula"><strong class="eng-formula-title">Câu tường thuật Dạng Câu hỏi (Reported Questions)</strong><table class="gram-table"><thead><tr><th>Loại câu hỏi</th><th>Công thức Tường thuật (Trật tự xuôi S + V!)</th></tr></thead><tbody><tr><td><b>Yes / No</b></td><td><code>S + asked (+ O) / wondered + if / whether + S + V(lùi thì)</code></td></tr><tr><td><b>Wh- Question</b></td><td><code>S + asked (+ O) / wanted to know + Wh- + S + V(lùi thì)</code></td></tr></tbody></table><ul><li><b>Bẫy cốt tử:</b> Bỏ hoàn toàn trợ động từ <i>do/does/did</i> và dấu hỏi chấm; tuyệt đối không đảo trợ động từ lên trước chủ ngữ.</li></ul></div>`,
  39: `<div class="eng-formula-box formula"><strong class="eng-formula-title">Tổng ôn Cột mốc 4: Thể Bị động & Câu Tường thuật</strong><ul><li><b>Ma trận Bị động:</b> Đơn (<code>am/is/are/was/were + V3</code>) · Tiếp diễn (<code>be + being + V3</code>) · Hoàn thành (<code>have/has + been + V3</code>) · Tương lai & Modal (<code>will/must/should + be + V3</code>).</li><li><b>Tường thuật Câu kể:</b> <code>told + O</code> vs <code>said (that)</code>; lùi 1 thì + đổi ngôi + đổi thời gian/nơi chốn.</li><li><b>Tường thuật Câu hỏi:</b> Dùng <code>if/whether</code> (Yes/No) hoặc giữ từ <code>Wh-</code>, bỏ <i>do/does/did</i>, đưa về trật tự khẳng định <code>S + V(lùi thì)</code>.</li></ul></div>`,
  41: `<div class="eng-formula-box formula"><strong class="eng-formula-title">Thì Tương lai tiếp diễn (Future Continuous)</strong><table class="gram-table"><thead><tr><th>Thể</th><th>Công thức</th></tr></thead><tbody><tr><td><b>(+) / (-)</b></td><td><code>S + will / won't + be + V-ing</code></td></tr><tr><td><b>(?)</b></td><td><code>(Wh-) + Will + S + be + V-ing?</code></td></tr></tbody></table><ul><li><b>Cách dùng:</b> Hành động sẽ đang trong quá trình diễn ra tại một mốc giờ cụ thể ở tương lai.</li><li><b>Dấu hiệu đặc trưng:</b> <i>at 8 PM tonight, at this time tomorrow / next week, all morning tomorrow, when + S + V(hiện tại)</i>.</li></ul></div>`,
  43: `<div class="eng-formula-box formula"><strong class="eng-formula-title">Động từ khuyết thiếu Suy đoán Hiện tại (Modals of Deduction)</strong><table class="gram-table"><thead><tr><th>Mức độ chắc chắn</th><th>Cấu trúc & Ý nghĩa</th></tr></thead><tbody><tr><td><b>95% Khẳng định</b></td><td><code>must + V / be V-ing</code>: Ắt hẳn là (có bằng chứng logic rõ ràng).</td></tr><tr><td><b>30–50% Khả năng</b></td><td><code>may / might / could (+ not) + V</code>: Có lẽ, có khả năng (<i>not sure, perhaps</i>).</td></tr><tr><td><b>95% Phủ định</b></td><td><code>can't + V</code>: Không thể nào là (trái ngược bằng chứng; không dùng <i>mustn't</i> để suy đoán).</td></tr></tbody></table></div>`,
  45: `<div class="eng-formula-box formula"><strong class="eng-formula-title">Phân biệt Used to + V & Be / Get used to + V-ing</strong><table class="gram-table"><thead><tr><th>Cấu trúc</th><th>Theo sau</th><th>Ý nghĩa cốt lõi</th></tr></thead><tbody><tr><td><b>used to</b></td><td><code>+ V nguyên mẫu</code></td><td>Đã từng làm/tồn tại trong quá khứ (nay đã chấm dứt). <code>(-) didn't use to</code> · <code>(?) Did + S + use to?</code></td></tr><tr><td><b>be used to</b></td><td><code>+ V-ing / Noun</code></td><td>Đã quen với việc gì ở hiện tại (= <i>be accustomed to</i>).</td></tr><tr><td><b>get used to</b></td><td><code>+ V-ing / Noun</code></td><td>Đang dần thích nghi, trở nên quen với việc gì.</td></tr></tbody></table></div>`,
  47: `<div class="eng-formula-box formula"><strong class="eng-formula-title">Hệ thống Cụm động từ Thông dụng (Common Phrasal Verbs)</strong><ul><li><b>Nhóm Look:</b> <i>look after</i> (chăm sóc), <i>look for</i> (tìm kiếm), <i>look up</i> (tra cứu), <i>look forward to + V-ing</i> (mong đợi).</li><li><b>Nhóm Điều khiển & Trì hoãn:</b> <i>turn on/off</i> (bật/tắt), <i>turn up/down</i> (vặn to/nhỏ; xuất hiện/từ chối), <i>put off</i> (trì hoãn), <i>put on</i> (mặc vào), <i>take off</i> (cởi ra; cất cánh).</li><li><b>Nhóm Khác & Quy tắc Đại từ:</b> <i>give up</i> (từ bỏ), <i>run out of</i> (hết sạch), <i>set up</i> (thành lập), <i>get on with</i> (hòa thuận). Đại từ (<i>it, them</i>) phải đứng <b>giữa</b> cụm tách được (<i>look it up</i>).</li></ul></div>`,
  49: `<div class="eng-formula-box formula"><strong class="eng-formula-title">Tổng ôn Cột mốc 5: Tương lai tiếp diễn, Suy đoán, Used to & Cụm V</strong><ul><li><b>Tương lai tiếp diễn:</b> <code>will be + V-ing</code> tại mốc giờ xác định (<i>at this time tomorrow, at 9 PM tonight</i>).</li><li><b>Suy đoán hiện tại:</b> <code>must + V</code> (chắc chắn đúng) · <code>may/might/could + V</code> (có lẽ) · <code>can't + V</code> (không thể nào).</li><li><b>Thói quen:</b> <code>used to + V</code> / <code>didn't use to + V</code> (quá khứ đã tắt) vs <code>be/get used to + V-ing</code> (quen với).</li><li><b>Cụm động từ:</b> Nhớ <code>look forward to + V-ing</code>, <code>put off = call off</code> (hoãn/hủy), <code>run out of</code> (cạn kiệt).</li></ul></div>`,
  51: `<div class="eng-formula-box formula"><strong class="eng-formula-title">Danh động từ (V-ing) & Động từ nguyên thể (to V) Nâng cao</strong><table class="gram-table"><thead><tr><th>Nhóm</th><th>Động từ & Cấu trúc tiêu biểu</th></tr></thead><tbody><tr><td><b>+ V-ing</b></td><td><i>avoid, suggest, consider, deny, admit, finish, mind, keep, practice</i> và sau mọi <b>giới từ</b> (<i>in, on, of, without, look forward to</i>).</td></tr><tr><td><b>+ to V</b></td><td><i>decide, manage, afford, refuse, promise, intend, hesitate, pretend</i> và <code>Adj + to V</code>.</td></tr><tr><td><b>Đổi nghĩa</b></td><td><code>remember/forget/regret + to V</code> (việc chưa làm/phải làm) vs <code>+ V-ing</code> (việc đã xảy ra) · <code>stop to V</code> (dừng lại để làm) vs <code>stop V-ing</code> (ngừng hẳn).</td></tr></tbody></table></div>`,
  53: `<div class="eng-formula-box formula"><strong class="eng-formula-title">Lượng từ (Quantifiers): Đếm được vs Không đếm được</strong><table class="gram-table"><thead><tr><th>Loại danh từ</th><th>Nhiều</th><th>Một ít (đủ dùng +)</th><th>Rất ít (hầu như không -)</th></tr></thead><tbody><tr><td><b>Số nhiều đếm được</b></td><td><code>many, a lot of, plenty of</code></td><td><code>a few</code></td><td><code>few</code></td></tr><tr><td><b>Không đếm được</b></td><td><code>much, a lot of, plenty of</code></td><td><code>a little</code></td><td><code>little</code></td></tr></tbody></table><ul><li><b>Some vs Any:</b> <code>some</code> dùng trong câu <code>(+)</code> và lời mời/đề nghị lịch sự (<i>Would you like / Could you...?</i>); <code>any</code> dùng trong câu <code>(-)</code> và <code>(?)</code>.</li><li><b>Danh từ luôn không đếm được:</b> <i>advice, information, furniture, luggage, equipment, traffic, news</i>.</li></ul></div>`,
  55: `<div class="eng-formula-box formula"><strong class="eng-formula-title">Giới từ In · On · At & Câu cảm thán What / How</strong><table class="gram-table"><thead><tr><th>Giới từ</th><th>Thời gian</th><th>Nơi chốn</th></tr></thead><tbody><tr><td><b>IN</b></td><td>Tháng, năm, mùa, thế kỷ, buổi (<i>in June, in 2026</i>)</td><td>Quốc gia, thành phố, không gian kín (<i>in Hanoi</i>)</td></tr><tr><td><b>ON</b></td><td>Thứ, ngày cụ thể (<i>on Monday, on May 10th</i>)</td><td>Bề mặt, tầng nhà, tên đường (<i>on the 3rd floor</i>)</td></tr><tr><td><b>AT</b></td><td>Giờ, khoảnh khắc, dịp lễ (<i>at 7 AM, at dawn/night/Tet</i>)</td><td>Số nhà cụ thể, điểm hẹn (<i>at 45 Hue St, at the stop</i>)</td></tr></tbody></table><ul><li><b>Cảm thán:</b> <code>What + (a/an) + Adj + Noun (+ S + V)!</code> (bỏ <i>a/an</i> trước danh từ số nhiều/không đếm được) · <code>How + Adj/Adv + S + V!</code></li></ul></div>`,
  57: `<div class="eng-formula-box formula"><strong class="eng-formula-title">Cấu trúc Sai khiến & Cầu khiến (Causatives)</strong><table class="gram-table"><thead><tr><th>Sắc thái</th><th>Chủ động (Tác động lên Người)</th><th>Bị động (Thuê làm cho Vật)</th></tr></thead><tbody><tr><td><b>Ép buộc / Cho phép</b></td><td><code>make / let + Người + V</code></td><td><code>be made + to V</code> · <code>be allowed + to V</code></td></tr><tr><td><b>Nhờ / Thuê (Have)</b></td><td><code>have + Người + V nguyên mẫu</code></td><td><code>have + Vật + V3/ed</code></td></tr><tr><td><b>Thuyết phục / Thuê (Get)</b></td><td><code>get + Người + to V</code></td><td><code>get + Vật + V3/ed</code></td></tr></tbody></table></div>`,
  59: `<div class="eng-formula-box formula"><strong class="eng-formula-title">Tổng đúc kết Toàn khóa A1 → B1 (Ngày 01–60)</strong><ul><li><b>Hệ thống Thì & Bị động:</b> 7 thì cốt lõi + Bị động <code>S + be (chia theo thì/modal) + V3/ed</code>.</li><li><b>Điều kiện & Tường thuật:</b> Điều kiện Loại 1 (<code>If + V(s/es), will + V</code>) vs Loại 2 (<code>If + V2/ed [were], would + V</code>); Tường thuật lùi 1 thì, câu hỏi giữ trật tự xuôi <code>S + V</code>.</li><li><b>Cấu trúc B1:</b> <code>used to + V</code> vs <code>be/get used to + V-ing</code> · <code>avoid/suggest/mind + V-ing</code> vs <code>decide/manage/afford + to V</code> · Lượng từ <code>a few / a little</code> · Cầu khiến <code>have/get + vật + V3/ed</code>.</li></ul></div>`,
  69: `<div class="eng-formula-box formula"><strong class="eng-formula-title">1. Đối chiếu 3 Thì Quá khứ Trọng tâm</strong><ul><li><b>Past Simple (<code>V2/ed</code>):</b> Sự kiện đã khép lại hoặc chuỗi hành động nối tiếp trong quá khứ.</li><li><b>Past Perfect (<code>had + V3/ed</code>):</b> Hoàn tất trước mốc/hành động quá khứ khác; nhấn mạnh kết quả, số lượng hoặc đi với <i>Stative Verbs</i>.</li><li><b>Past Perfect Continuous (<code>had been + V-ing</code>):</b> Quá trình kéo dài liên tục trước mốc quá khứ hoặc để lại dấu vết.</li></ul></div><div class="eng-formula-box formula"><strong class="eng-formula-title">2. Câu điều kiện Loại 3 & Đảo ngữ</strong><ul><li><b>Chuẩn:</b> <code>If + S + had (not) + V3/ed, S + would/could/might (not) + have + V3/ed</code>.</li><li><b>Đảo ngữ & Cụm thay If:</b> <code>Had + S + (not) + V3/ed, ...</code> · <code>But for / Without + Noun, S + would/could + have + V3/ed</code>.</li></ul></div>`,
  81: `<div class="eng-formula-box formula"><strong class="eng-formula-title">1. Hệ thống Đại từ & Trạng từ Quan hệ</strong><ul><li><b>Người:</b> <code>who</code> (S/O) · <code>whom</code> (O) | <b>Vật:</b> <code>which</code> | <b>Người hoặc vật:</b> <code>that</code></li><li><b>Sở hữu:</b> <code>whose + Noun</code> | <b>Nơi chốn / Thời gian / Lý do:</b> <code>where / when / why</code></li></ul></div><div class="eng-formula-box formula"><strong class="eng-formula-title">2. Mệnh đề Xác định vs Không xác định</strong><ul><li><b>Defining (không dấu phẩy):</b> Xác định danh từ đứng trước; dùng được <code>that</code>; bỏ được đại từ khi làm tân ngữ.</li><li><b>Non-defining (có dấu phẩy · sau Tên riêng, <i>this/that/my + N</i>):</b> Cấm dùng <code>that</code> sau dấu phẩy và cấm lược bỏ đại từ.</li><li><b>Mở rộng:</b> <code>, which + V(số ít)</code> thay thế cho toàn bộ mệnh đề đứng trước (<i>"điều này..."</i>).</li></ul></div>`,
  89: `<div class="eng-formula-box formula"><strong class="eng-formula-title">1. Mệnh đề Quan hệ Chuẩn Học thuật</strong><ul><li><b>Non-defining:</b> Cấm dùng <code>that</code>; dùng <code>, which + V(số ít)</code> thay cho cả mệnh đề trước; <code>whose + N</code> chỉ sở hữu cho người/vật.</li><li><b>Rút gọn MĐQH:</b> Chủ động → <code>V-ing</code> · Bị động → <code>V3/ed</code> · Sau <i>the first/last/only</i> & so sánh nhất → <code>to V / to be V3/ed</code>.</li><li><b>Giới từ & Lượng từ:</b> <code>Prep + whom / which / whose + N</code> · <code>all / most / many / none / two + of whom / of which</code>.</li></ul></div><div class="eng-formula-box formula"><strong class="eng-formula-title">2. Mệnh đề Phân từ Đồng Chủ ngữ</strong><ul><li><b>Đầu câu:</b> Chủ động đồng thời → <code>V-ing</code> · Xảy ra trước → <code>Having + V3/ed</code> · Bị động → <code>V3/ed</code> hoặc <code>Having been + V3/ed</code>.</li></ul></div>`,
  99: `<div class="eng-formula-box formula"><strong class="eng-formula-title">1. Trọng tâm Ngày 91–97: Tương lai Hoàn thành & Bị động Khách quan</strong><ul><li><b>Future Perfect:</b> <code>will have + V3/ed</code> (trước mốc TL) vs <code>will have been + V-ing</code> (liên tục <code>by... for...</code>).</li><li><b>Causative & Need:</b> <code>have/get + vật + V3/ed</code> · <code>Vật + need/require + V-ing</code> (hoặc <code>to be V3/ed</code>).</li><li><b>Impersonal Passive:</b> <code>It is said/believed that...</code> ⇄ <code>S + is said/believed + to V</code> (hoặc <code>to have V3/ed</code>).</li></ul></div><div class="eng-formula-box formula"><strong class="eng-formula-title">2. Ôn Liên thông Ngày 61–89</strong><ul><li><b>Ngày 61–69:</b> <code>had V3</code>, <code>had been V-ing</code>, ĐK Loại 3 & Đảo <code>Had + S + V3</code>.</li><li><b>Ngày 71–79:</b> ĐK Hỗn hợp, <code>wish / if only / high time</code>, <code>Modal + have V3</code>.</li><li><b>Ngày 81–89:</b> <code>Prep + whom/which</code>, Rút gọn <code>V-ing/V3/to V</code>, Phân từ <code>Having V3</code>.</li></ul></div>`,
  109: `<div class="eng-formula-box formula"><strong class="eng-formula-title">1. Động từ Tường thuật & Thức Giả định</strong><ul><li><b>Reporting Verbs:</b> <code>deny / admit / suggest + V-ing</code> · <code>insist on / apologize for / accuse sb of + V-ing</code> · <code>urge / advise / persuade + O + to V</code>.</li><li><b>Mandative Subjunctive:</b> Sau <code>demand, recommend, propose, insist, stipulate</code> hoặc <code>It is essential / vital / imperative + that</code> → <code>S + (should) + V(bare)</code> (Phủ định: <code>not + V</code>; Bị động: <code>be + V3/ed</code>).</li></ul></div><div class="eng-formula-box formula"><strong class="eng-formula-title">2. Giả định Lùi thì & Câu Chẻ Nhấn mạnh</strong><ul><li><b>Unreal Past:</b> <code>It's (high) time + S + V2/ed</code> · <code>S1 + would rather + S2 + V2/ed (HT) / had V3 (QK)</code> · <code>had better (not) + V(bare)</code>.</li><li><b>Cleft:</b> <code>It is/was + [X] + that/who...</code> · <code>What + S + V + is/was + [X] / (to) V</code>.</li></ul></div>`,
  115: `<div class="eng-formula-box formula"><strong class="eng-formula-title">1. Ba Công thức Đảo ngữ Điều kiện (Bỏ If)</strong><table class="gram-table"><thead><tr><th>Loại</th><th>Công thức Đảo ngữ Đầu câu</th></tr></thead><tbody><tr><td><b>Loại 1 (Should)</b></td><td><code>Should + S + (not) + V(bare), S + will / may / V(mệnh lệnh)...</code></td></tr><tr><td><b>Loại 2 (Were)</b></td><td><code>Were + S + (not) + Adj/Noun / to V, S + would / could + V(bare)</code></td></tr><tr><td><b>Loại 3 (Had)</b></td><td><code>Had + S + (not) + V3/ed, S + would / could / might + have + V3/ed</code></td></tr></tbody></table><ul><li><b>Quy tắc chữ NOT:</b> Luôn đặt <code>not</code> ngay <b>sau chủ ngữ</b> (<i>Should you not..., Were they not to..., Had we not...</i>); tuyệt đối không viết tắt ở đầu câu.</li></ul></div>`,
  117: `<div class="eng-formula-box formula"><strong class="eng-formula-title">1. Chuyển đổi Although ⇄ Despite / In spite of</strong><ul><li><b>Cộng mệnh đề:</b> <code>Although / Even though / Though + S + V, S + V</code>.</li><li><b>Cộng cụm danh từ / V-ing:</b> <code>Despite / In spite of + Noun Phrase / V-ing</code> (cấm viết <i>despite of</i>).</li><li><b>Cầu nối mệnh đề:</b> <code>Despite / In spite of + the fact that + S + V, S + V</code>.</li></ul></div><div class="eng-formula-box formula"><strong class="eng-formula-title">2. Nhượng bộ B1+/B2: Much as & Đảo Tính từ / Trạng từ</strong><ul><li><b>Much as + S + V:</b> Đi với động từ cảm xúc (<i>admire, respect, appreciate, would like</i>) mang nghĩa "Dù rất... nhưng...".</li><li><b>Đảo ngữ nhượng bộ:</b> <code>Adj / Adv + as / though + S + be / V, S + V</code> (cấm dùng <i>although</i> ở vị trí đảo này).</li></ul></div>`,
  119: `<div class="eng-formula-box formula"><strong class="eng-formula-title">1. Đảo ngữ Phủ định, Tức thời & Giới hạn</strong><ul><li><b>Đầu câu:</b> <code>Never/Seldom/Rarely/Little/Under no circumstances + Aux + S + V</code>.</li><li><b>Tức thời:</b> <code>Hardly/Scarcely had S V3 when S V2</code> · <code>No sooner had S V3 than S V2</code> · <code>Not only Aux S V, but S also V</code>.</li><li><b>Đảo vế 2:</b> <code>Only after/Only when/Not until + S V + Aux S V</code>.</li></ul></div><div class="eng-formula-box formula"><strong class="eng-formula-title">2. Đảo ngữ Điều kiện & Nhượng bộ</strong><ul><li><b>ĐK 1/2/3:</b> <code>Should S V</code> · <code>Were S Adj/to V</code> · <code>Had S V3/ed</code> (đặt <code>not</code> sau <code>S</code>).</li><li><b>Nhượng bộ:</b> <code>Despite/In spite of + N/V-ing/the fact that S V</code> · <code>Much as S V</code> · <code>Adj/Adv + as/though + S V</code>.</li></ul></div>`,
  121: `<div class="eng-formula-box formula"><strong class="eng-formula-title">1. Cụm từ & Mệnh đề chỉ Mục đích</strong><ul><li><b>Nguyên mẫu & Hữu hạn:</b> <code>so as (not) to / in order (not) to + V0</code> · <code>so that / in order that + S + may/might/can/could/will/would + V0</code>.</li><li><b>Phòng ngừa (Kẻo mà):</b> <code>for fear that + S + might/should + V0</code> = <code>for fear of + V-ing</code> · <code>lest + S + (should) + V0</code>.</li></ul></div><div class="eng-formula-box formula"><strong class="eng-formula-title">2. Mệnh đề chỉ Kết quả</strong><ul><li><b>So ... that:</b> <code>so + Adj/Adv + that + S + V</code> · <code>so + many/few/much/little + N + that...</code></li><li><b>Such ... that:</b> <code>such + (a/an) + Adj + Noun + that + S + V</code>.</li><li><b>Đảo trang trọng N số ít:</b> <code>so + Adj + a/an + N(số ít) + that + S + V</code>.</li></ul></div>`,
  127: `<div class="eng-formula-box formula"><strong class="eng-formula-title">1. Phân biệt Nhóm 2 Đối tượng vs Từ 3 Đối tượng</strong><ul><li><b>Đúng 2 đối tượng:</b> <code>both (of the) + N(số nhiều)</code> · <code>either / neither of the + N(số nhiều) + V(số ít)</code>.</li><li><b>Từ 3 đối tượng:</b> <code>all / none of the + N</code> (<code>none of</code> ưu tiên <code>V số ít</code> trong học thuật).</li><li><b>Each vs Every:</b> <code>Each</code> dùng cho <code>>= 2</code> và đi trực tiếp trước <code>of</code>; <code>Every</code> dùng cho <code>>= 3</code> và phải viết <code>every one of the...</code>.</li></ul></div><div class="eng-formula-box formula"><strong class="eng-formula-title">2. Lượng từ Đếm được vs Không đếm được</strong><ul><li><b>Không đếm được:</b> <code>a great deal of / a large amount of / little / a little + N + V(số ít)</code>.</li><li><b>Đếm được số nhiều:</b> <code>A number of + N + V(số nhiều)</code> vs <code>The number of + N + V(số ít)</code>.</li></ul></div>`,
  129: `<div class="eng-formula-box formula"><strong class="eng-formula-title">1. Mục đích, Kết quả, Lý do & Tương phản</strong><ul><li><b>Purpose:</b> <code>so as (not) to V0</code> · <code>in order that S may/might V0</code> · <code>for fear of V-ing</code> · <code>lest S (should) V0</code>.</li><li><b>Result:</b> <code>so Adj/Adv that</code> · <code>such (a/an) Adj N that</code> · <code>so Adj a/an N(ít) that</code>.</li><li><b>Reason & Contrast:</b> <code>Now that/Seeing that/Inasmuch as + S V</code> · <code>whereas/while</code>.</li></ul></div><div class="eng-formula-box formula"><strong class="eng-formula-title">2. Mạo từ Học thuật & Lượng từ Thống kê</strong><ul><li><b>Articles:</b> <code>The + Adj + V(nhiều)</code>; rỗng <code>Ø</code> cho khái niệm chung vs <code>The N of...</code> xác định.</li><li><b>Quantifiers:</b> Nhóm 2 (<code>both/either/neither</code>) vs <code>>=3</code> (<code>all/none/every one of</code>); <code>The number of + V(ít)</code> vs <code>A number of + V(nhiều)</code>.</li></ul></div>`,
  131: `<div class="eng-formula-box formula"><strong class="eng-formula-title">1. Chia theo Chủ ngữ Đầu (S1) vs Chủ ngữ Gần (S2)</strong><ul><li><b>Theo S1:</b> <code>S1 + as well as / along with / together with / accompanied by / in addition to + S2 + V(theo S1)</code>.</li><li><b>Theo S2:</b> <code>Neither S1 nor S2</code> · <code>Either S1 or S2</code> · <code>Not only S1 but also S2 + V(theo S2)</code>.</li></ul></div><div class="eng-formula-box formula"><strong class="eng-formula-title">2. Phần trăm, Phân số & Danh từ Hình thái Đặc biệt</strong><ul><li><b>Phân số / Phần trăm / The majority of / Half of + Noun:</b> Động từ chia theo <b>Noun sau <i>of</i></b>.</li><li><b>Đồng hình ít & nhiều (-s):</b> <code>a species / series / means + V(ít)</code> vs <code>many species / series + V(nhiều)</code>.</li><li><b>Ngành học đuôi -ics:</b> <code>genetics, economics, linguistics, acoustics + V(số ít)</code>.</li></ul></div>`,
  135: `<div class="eng-formula-box formula"><strong class="eng-formula-title">1. Danh động từ Hoàn thành (Perfect Gerund)</strong><ul><li><b>Công thức:</b> <code>Verb / Prep + (not) having + V3/ed</code>.</li><li><b>Cách dùng:</b> Hành động <code>V-ing</code> hoàn tất <b>trước</b> động từ chính; đi sau <code>admit, deny, recall, regret, accuse O of, apologize for</code>.</li></ul></div><div class="eng-formula-box formula"><strong class="eng-formula-title">2. Nguyên mẫu Hoàn thành (Perfect Infinitive)</strong><ul><li><b>Công thức:</b> <code>seem / appear / claim / pretend / be reported + (not) to have + V3/ed</code> (xảy ra trước động từ chính).</li><li><b>Ý định bất thành:</b> <code>would like / meant / intended / hoped + to have + V3/ed</code>.</li><li><b>Đối chiếu sở thích:</b> <code>prefer + V-ing + to + V-ing</code> = <code>would rather + V0 + than + V0</code>.</li></ul></div>`,
  139: `<div class="eng-formula-box formula"><strong class="eng-formula-title">1. Hòa hợp Chủ · Vị & So sánh Học thuật</strong><ul><li><b>S-V Agreement:</b> <code>S1 + as well as/together with + S2 → V(S1)</code> · <code>Neither/Either/Not only S1 ... S2 → V(S2)</code> · <code>%/Phân số + of + N → V(N)</code> · <code>Each/Every → V(ít)</code>.</li><li><b>Comparisons:</b> <code>The + comparative + S + V, the + comparative + S + V</code> · <code>twice/three times as + Adj/Adv + as</code> · Mức độ <code>far/considerably</code> vs <code>slightly/marginally</code>.</li></ul></div><div class="eng-formula-box formula"><strong class="eng-formula-title">2. Gerund & Infinitive Hoàn thành / Bị động</strong><ul><li><b>Hoàn thành chủ động:</b> <code>having + V3/ed</code> · <code>to have + V3/ed</code> · <code>prefer V-ing to V-ing</code>.</li><li><b>Bị động:</b> <code>being V3/ed</code> · <code>having been V3/ed</code> · <code>to be V3/ed</code> · <code>to have been V3/ed</code>.</li></ul></div>`,
  155: `<div class="eng-formula-box formula"><strong class="eng-formula-title">1. Collocations Nghiên cứu, Đồng thuận & Rủi ro</strong><ul><li><code>conduct / carry out / undertake + research / a survey / an investigation</code> (không viết <i>make research</i>).</li><li><code>reach / arrive at + a consensus / a compromise</code> (không viết <i>do a consensus</i>).</li><li><code>pose + a threat / a challenge / a risk + to + N</code>.</li></ul></div><div class="eng-formula-box formula"><strong class="eng-formula-title">2. Collocations Quản trị & Tác động Học thuật</strong><ul><li><code>exert + influence / pressure / control + on / over + N</code>.</li><li><code>allocate + resources / funds / capital + to + N</code>.</li><li><code>bridge + the gap / the divide + between A and B</code> · <code>yield + results / insights / returns</code>.</li></ul></div>`,
  167: `<div class="eng-formula-box formula"><strong class="eng-formula-title">1. Chuẩn Trang trọng: Không viết tắt & Động từ Học thuật</strong><ul><li><b>Không viết tắt:</b> Dùng <code>cannot, do not, will not, it is</code> thay cho dạng rút gọn.</li><li><code>find out</code> → <code>ascertain / determine</code> · <code>fix / put right</code> → <code>rectify</code>.</li><li><code>speed up</code> → <code>expedite / accelerate</code> · <code>start</code> → <code>commence / initiate</code>.</li><li><code>end</code> → <code>terminate / conclude</code> · <code>try hard</code> → <code>endeavor</code>.</li></ul></div><div class="eng-formula-box formula"><strong class="eng-formula-title">2. Cụm Giới từ & Yêu cầu Lịch sự Khách quan</strong><ul><li><code>before</code> → <code>prior to</code> · <code>after</code> → <code>subsequent to</code> · <code>about</code> → <code>regarding / concerning</code>.</li><li><code>as rules say</code> → <code>in accordance with / pursuant to regulations</code>.</li><li><code>Can you tell me...?</code> → <code>I would appreciate it if you could inform me whether...</code></li></ul></div>`,
  171: `<div class="eng-formula-box formula"><strong class="eng-formula-title">1. Phối hợp Thì Tự sự Quá khứ</strong><ul><li><b>Past Simple (<code>V2/ed</code>):</b> Chuỗi sự kiện lịch sử đã khép lại tại mốc thời gian xác định.</li><li><b>Past Perfect Continuous (<code>had been + V-ing</code>):</b> Quá trình diễn ra liên tục trước một cột mốc quá khứ và là nguyên nhân dẫn tới cột mốc đó.</li></ul></div><div class="eng-formula-box formula"><strong class="eng-formula-title">2. Chuyển sang Thì Phân tích Học thuật</strong><ul><li><b>Historiographical Present (<code>V/V-s</code>):</b> Dùng Hiện tại đơn khi trích dẫn nhận định học giả hoặc phân tích giá trị hiện hành của tư liệu/tác phẩm.</li><li><b>Present Perfect (<code>have/has + V3</code>):</b> Tổng kết xu hướng nghiên cứu từ quá khứ đến hiện tại.</li><li><b>Future Perfect Continuous (<code>will have been + V-ing</code>):</b> Độ dài liên tục tính đến mốc tương lai.</li></ul></div>`,
  175: `<div class="eng-formula-box formula"><strong class="eng-formula-title">1. Bẫy Phân từ Treo & Hòa hợp Chủ · Vị</strong><ul><li><b>Dangling Participle:</b> Chủ ngữ ngay sau dấu phẩy bắt buộc là chủ thể của <code>V-ing / V3 / Having V3</code> đầu câu.</li><li><b>Cụm xen giữa:</b> Động từ chia theo <code>S1</code> đứng trước <code>along with, together with, as well as, accompanied by, in addition to</code>.</li></ul></div><div class="eng-formula-box formula"><strong class="eng-formula-title">2. Bốn Công thức Paraphrase B2 Trọng tâm</strong><ul><li><b>Đảo ngữ Phủ định / Giới hạn:</b> <code>Little / Seldom / Under no circumstances / Only by V-ing + Aux + S + V</code>.</li><li><b>Giả định:</b> <code>stipulate / demand / insist / essential / imperative + that + S + V(bare) / be V3</code>.</li><li><b>Bị động khách quan & Nhượng bộ đảo:</b> <code>S + is/are thought to have V3</code> · <code>Adj/Adv + as/though + S + V</code>.</li></ul></div>`,
  179: `<div class="eng-formula-box formula"><strong class="eng-formula-title">1. Hệ thống Ngữ pháp Chặng 1–5 (A1 → B1+)</strong><ul><li><b>Chặng 1–2 (A1–A2):</b> Hệ thống thì nền tảng, Mạo từ, Lượng từ, So sánh, Khuyết thiếu, Câu hỏi đuôi & Điều kiện loại 1–2.</li><li><b>Chặng 3–4 (A2+–B1):</b> Thể Bị động, Tường thuật, Tương lai tiếp diễn, Suy đoán, <i>Used to/Be used to</i>, <i>V-ing/to V</i>, Cụm động từ & Cầu khiến.</li><li><b>Chặng 5 (B1+):</b> Điều kiện loại 3 & Hỗn hợp, <i>Wish/High time</i>, <code>Modal + have V3</code>, Rút gọn MĐQH & Phân từ, Bị động khách quan, Câu chẻ, Giả định & Đảo ngữ.</li></ul></div><div class="eng-formula-box formula"><strong class="eng-formula-title">2. Đỉnh cao Học thuật Chặng 6 (B2)</strong><ul><li><b>Văn phong B2:</b> Danh từ hóa, Rào đón (<i>Hedging</i>), Liên từ học thuật, Tỉnh lược & Thế từ, Song hành, Collocations & Register trang trọng.</li></ul></div>`
};

function compressS5S6OddGrammarHtml(dayNum, rawHtml) {
  let html = sanitizeHtmlDisplayDash(rawHtml);

  // Convert bullet + <br/> blocks in B2 explanations into clean <ul><li> lists
  html = html.replace(
    /(<strong class="eng-formula-title">[\s\S]*?<\/strong>)\s*([\s\S]*?)(?=<\/div>)/g,
    (full, titleTag, body) => {
      if (/<ul|<table/i.test(body)) return titleTag + body;
      const rawLines = body
        .split(/<br\s*\/?>/i)
        .map(s => s.replace(/^\s*(?:•|-|\d+\.)\s*/, '').trim())
        .filter(Boolean);
      if (!rawLines.length) return titleTag + body;
      return `${titleTag}<ul>${rawLines.map(l => `<li>${l}</li>`).join('')}</ul>`;
    }
  );

  // Remove conversational <p> filler intros inside formula boxes when followed by <ul>
  html = html.replace(/<p>[\s\S]*?<\/p>\s*(?=<ul>)/gi, '');

  // If word count is already <= 140, keep intact!
  if (wordCount(html) <= 140) return html;

  // Step 1: Remove inline "Ví dụ:" / "<br><i>Ví dụ:...</i>" lines EXCEPT Day 83's required <s>which emit</s>!
  html = html.replace(/<br\s*\/?>\s*<i>Ví dụ:<\/i>[^<]*(?:<(?!\/li>)[^<]*)*?(?=<\/li>)/gi, seg => {
    if (dayNum === 83 && seg.includes('<s>which emit</s>')) {
      return ' (<i>Factories <s>which emit</s> <b>emitting</b> fumes</i>)';
    }
    return '';
  });
  html = html.replace(/<li>\s*<i>Ví dụ:<\/i>[\s\S]*?<\/li>/gi, seg => {
    if (dayNum === 83 && seg.includes('<s>which emit</s>')) return seg;
    return '';
  });
  html = html.replace(/<br\s*\/?>\s*<i>Ví dụ:[\s\S]*?<\/i>/gi, seg => {
    if (dayNum === 83 && seg.includes('<s>which emit</s>')) return seg;
    return '';
  });

  if (wordCount(html) <= 140) return html;

  // Step 2: Trim trailing parenthetical verbose notes / inline example italics inside <li> while keeping formulas & <code> intact
  html = html.replace(/\s*\(<i>[^<]{28,}<\/i>\)/g, '');
  html = html.replace(/\s*·\s*<i>[A-Z][^<]{24,}<\/i>/g, '');
  html = html.replace(/<li>\s*<i>Lưu ý:<\/i>[\s\S]*?<\/li>/gi, '');

  if (wordCount(html) <= 140) return html;

  // Step 3: Compact verbose Vietnamese filler phrases without touching any <code> or <s> tags
  const compactPairs = [
    [/Trong bài thi viết B2–C1 \(IELTS Writing Task 2 \/ TOEFL\), thí sinh <b>KHÔNG ĐƯỢC<\/b> dùng/g, 'Tránh dùng'],
    [/Ngược lại, các <b>Ẩn dụ cố định trang trọng \(Formal Metaphorical Idioms\)<\/b> lại giúp bài viết đạt điểm từ vựng rất cao:/g, 'Ưu tiên ẩn dụ học thuật:'],
    [/Khi đại từ quan hệ làm chủ ngữ của động từ CHỦ ĐỘNG, ta bỏ/g, 'Bỏ'],
    [/Khi đại từ quan hệ làm chủ ngữ của động từ BỊ ĐỘNG, ta bỏ/g, 'Bỏ'],
    [/Trong cả 3 loại đảo ngữ điều kiện, chữ/g, 'Chữ'],
    [/Tuyệt đối không viết tắt <i>Shouldn't \/ Weren't \/ Hadn't<\/i> ở đầu câu!/g, 'Không viết tắt ở đầu câu.'],
    [/Khi rút gọn mệnh đề đầu câu bằng <code>V-ing \/ V3 \/ Having V3<\/code>, chủ ngữ ngay sau dấu phẩy <b>PHẢI<\/b> chính là chủ thể thực hiện\/chịu tác động của phân từ đó!/g, 'Chủ ngữ sau dấu phẩy phải là chủ thể của <code>V-ing / V3 / Having V3</code> đầu câu.'],
    [/Động từ chia theo danh từ <b>TRƯỚC<\/b> các cụm/g, 'Chia theo S1 đứng trước'],
    [/Cực kỳ cẩn thận! Khi câu bắt đầu bằng/g, 'Với'],
    [/một mệnh đề phụ, ta <b>KHÔNG đảo ngữ ở mệnh đề phụ đó<\/b>, mà <b>ĐẢO NGỮ Ở MỆNH ĐỀ CHÍNH \(vế thứ 2\)<\/b>:/g, 'mệnh đề phụ, chỉ đảo ngữ ở mệnh đề chính (vế 2):'],
    [/Thường đi với các động từ chỉ cảm xúc, sự trân trọng hoặc mong muốn/g, 'Đi với động từ cảm xúc'],
    [/Danh từ tập hợp số nhiều chỉ cả một tầng lớp\/nhóm người:/g, 'Chỉ nhóm người trong xã hội:'],
    [/Dùng với danh từ không đếm được\/trừu tượng hoặc danh từ số nhiều khi nói <b>khái quát \(generic reference\)<\/b>:/g, 'Danh từ trừu tượng/số nhiều nghĩa khái quát:'],
    [/Không dùng <i>the<\/i> khi nói về mục đích hoạt động cốt lõi/g, 'Rỗng (Ø) cho mục đích cốt lõi'],
    [/nhưng dùng <i>the<\/i> khi nói về tòa nhà\/cơ sở vật chất cụ thể/g, 'dùng <i>the</i> cho tòa nhà cụ thể']
  ];
  for (const [re, rep] of compactPairs) {
    html = html.replace(re, rep);
  }

  // Step 4: Progressive non-formula tightening until <= 138 words (preserving <code> and Day 83 <s>which emit</s>)
  if (wordCount(html) > 138) {
    html = html.replace(/(<li>[\s\S]*?<\/li>)/g, li => {
      if (dayNum === 83 && li.includes('<s>which emit</s>')) return li;
      return li
        .replace(/<br\s*\/?>\s*<i>[\s\S]*?<\/li>$/i, '</li>')
        .replace(/\s*\(<i>[\s\S]*?<\/i>\)/g, '')
        .replace(/:\s*<i>[\s\S]*?<\/i>\.?/g, '.')
        .replace(/<li><i>Ví dụ[^<]*<\/i>[\s\S]*?<\/li>/gi, '');
    });
  }
  if (wordCount(html) > 138) {
    // Drop pure-italic example <li> rows that contain no <code> tag
    html = html.replace(/<li>\s*<i>[\s\S]*?<\/li>/g, li => (li.includes('<code') || (dayNum === 83 && li.includes('<s>which emit</s>')) ? li : ''));
    // Protect <code>...</code> spans before dropping explanatory parentheticals outside <code> tags
    const codeSpans1 = [];
    html = html
      .replace(/<code>[\s\S]*?<\/code>/g, m => `__CODE1_${codeSpans1.push(m) - 1}__`)
      .replace(/\s*\([^()<>]{14,}\)/g, '')
      .replace(/__CODE1_(\d+)__/g, (_, i) => codeSpans1[Number(i)]);
  }
  if (wordCount(html) > 138) {
    // Drop short non-code parentheticals inside titles and bullets & verbose commentary clauses
    const codeSpans2 = [];
    html = html
      .replace(/<code>[\s\S]*?<\/code>/g, m => `__CODE2_${codeSpans2.push(m) - 1}__`)
      .replace(/(<strong class="eng-formula-title">[^<]*?)\s*\([^()<>]+\)(<\/strong>)/g, '$1$2')
      .replace(/<li>Trong khoa học và phản biện[\s\S]*?<\/li>/gi, '')
      .replace(/<li>Nhiều Phrasal Verbs tài chính[\s\S]*?<\/li>/gi, '')
      .replace(/Khác với <i>although<\/i>[\s\S]*?(?=<\/li>)/gi, 'Đối chiếu trực tiếp hai sự thật hoặc hai xu hướng trái ngược.')
      .replace(/,\s*thường dùng để bày tỏ[\s\S]*?(?=<\/li>)/gi, '.')
      .replace(/\(thường đi kèm[\s\S]*?\)/gi, '')
      .replace(/\s*\([^()<>]{6,}\)/g, '')
      .replace(/__CODE2_(\d+)__/g, (_, i) => codeSpans2[Number(i)]);
  }
  if (wordCount(html) > 138) {
    // Final pass: compact remaining multi-sentence prose tails after formulas inside <li>
    html = html.replace(/(<\/code>)\s*(?:·|-|:)\s*[^<]{32,}(?=<\/li>)/g, '$1');
    html = html.replace(/(<li><b>[^<]+<\/b>\s*<code>[^<]+<\/code>)[^<]{28,}(?=<\/li>)/g, '$1.');
  }

  // Clean up any empty <li></li> left behind
  html = html.replace(/<li>\s*<\/li>/g, '');

  return html.replace(/\s{2,}/g, ' ').trim();
}

function truncateWordsClean(str, maxWords) {
  const txt = sanitizeDisplayDash(stripHtml(str));
  const words = txt.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return txt;
  return words.slice(0, maxWords).join(' ').replace(/[,;:\s]+$/, '') + '.';
}

function buildCrispEvenCheatSheet(oddDayObj) {
  const g = oddDayObj.grammar || {};
  const basePoint = truncateWordsClean(g.point || oddDayObj.title, 9);
  const cm = g.commonMistake || {
    wrong: 'Using the wrong tense or word form in context.',
    right: 'Checking time markers and subject-verb agreement before answering.',
    note: 'Luôn xác định dấu hiệu thời gian và chủ ngữ trước khi chia động từ.'
  };
  const cleanTipBody = truncateWordsClean(
    String(g.memoryTip || 'Nắm vững công thức gốc và dấu hiệu nhận biết trong câu.')
      .replace(/^(?:Mẹo ghi nhớ nhanh|Chiến thuật[^:]*|Ôn nhanh[^:]*):\s*/i, ''),
    22
  );
  const cleanWrong = truncateWordsClean(cm.wrong, 9);
  const cleanRight = truncateWordsClean(cm.right, 9);
  const cleanNote = truncateWordsClean(cm.note, 13);

  return {
    point: `Tóm tắt 30 giây: ${basePoint}`,
    explanation: `<div class="eng-formula-box formula"><strong class="eng-formula-title">Tóm tắt 30 giây · ${basePoint}</strong><ul><li><b>Quy tắc cốt lõi:</b> ${cleanTipBody}</li><li><b>Tránh bẫy thường gặp:</b> Không dùng <s>${cleanWrong}</s> → Dùng chuẩn <b>${cleanRight}</b> (${cleanNote})</li></ul></div>`,
    examples: (g.examples || []).map(ex => ({
      en: sanitizeHtmlDisplayDash(typeof ex === 'string' ? ex : ex.en),
      vi: sanitizeDisplayDash(typeof ex === 'string' ? '' : ex.vi)
    })),
    commonMistake: {
      wrong: sanitizeDisplayDash(stripHtml(cm.wrong)),
      right: sanitizeDisplayDash(stripHtml(cm.right)),
      note: sanitizeDisplayDash(stripHtml(cm.note))
    },
    memoryTip: `Ôn nhanh Ngày ${pad2(oddDayObj.day)}: ${cleanTipBody}`
  };
}

/* ==========================================================================
 * 6. 18 Curated Real-World Post-Exam Dialogues + Expanded A1-A2 Dialogues
 * ========================================================================== */

const CURATED_POST_EXAM_DIALOGUES = {
  10: {
    titleVi: 'Tình huống: Lên lịch cuối tuần tại câu lạc bộ bảo vệ môi trường',
    lines: [
      { speaker: 'Anna', en: 'Hi Ben! What is on our environmental protection club schedule this Sunday?', vi: 'Chào Ben! Lịch trình câu lạc bộ bảo vệ môi trường của chúng mình Chủ nhật này có gì thế?' },
      { speaker: 'Ben', en: 'We are going to clean the riverside park at 7 AM, and thirty volunteers have already joined.', vi: 'Tụi mình dự định dọn sạch công viên ven sông lúc 7 giờ sáng, và ba mươi tình nguyện viên đã đăng ký rồi.' },
      { speaker: 'Anna', en: 'That is wonderful progress! Have you ever organized a green event like this before?', vi: 'Đó là bước tiến tuyệt vời đấy! Trước đây cậu đã từng tổ chức sự kiện xanh nào như vậy chưa?' },
      { speaker: 'Ben', en: 'Yes, last autumn we planted fifty trees while local students were collecting plastic waste.', vi: 'Rồi, mùa thu năm ngoái tụi mình đã trồng năm mươi cây xanh trong lúc học sinh địa phương thu gom rác nhựa.' },
      { speaker: 'Anna', en: 'I feel confident that this weekend will be a great experience for everyone.', vi: 'Mình tin chắc cuối tuần này sẽ là một trải nghiệm đáng nhớ cho tất cả mọi người.' },
      { speaker: 'Ben', en: 'Me too! The weather is sunny right now, so I will send the final reminder tonight.', vi: 'Mình cũng vậy! Hiện thời tiết đang nắng đẹp, nên tối nay mình sẽ gửi tin nhắn nhắc lịch cuối cùng.' }
    ]
  },
  20: {
    titleVi: 'Tình huống: Chọn điểm đến du lịch ngoại ô dịp nghỉ lễ',
    lines: [
      { speaker: 'Mai', en: 'Khoa, living in a busy metropolis is getting noisy, isn\'t it?', vi: 'Khoa ơi, sống ở một đô thị lớn nhộn nhịp ngày càng ồn ào, phải không?' },
      { speaker: 'Khoa', en: 'It really is! I fancy visiting a quiet suburb or a mountain village this weekend.', vi: 'Đúng thật đấy! Cuối tuần này mình thích ghé thăm một vùng ngoại ô yên tĩnh hoặc một ngôi làng trên núi.' },
      { speaker: 'Mai', en: 'Which destination is more affordable for students, Ba Vi or Tam Dao?', vi: 'Điểm đến nào có chi phí hợp lý hơn cho sinh viên, Ba Vì hay Tam Đảo nhỉ?' },
      { speaker: 'Khoa', en: 'Ba Vi is closer and cheaper than Tam Dao, and it has the freshest air near Hanoi.', vi: 'Ba Vì gần và rẻ hơn Tam Đảo, lại có bầu không khí trong lành nhất gần Hà Nội.' },
      { speaker: 'Mai', en: 'You are really enthusiastic about camping outdoors, aren\'t you?', vi: 'Cậu thực sự rất hào hứng với việc cắm trại ngoài trời, đúng không?' },
      { speaker: 'Khoa', en: 'Always! Let\'s book an early bus ticket tomorrow morning, shall we?', vi: 'Luôn luôn thế mà! Sáng mai tụi mình đặt vé xe buýt chuyến sớm nhé, được không?' }
    ]
  },
  30: {
    titleVi: 'Tình huống: Tư vấn an toàn trước chuyến đạp xe đường dài',
    lines: [
      { speaker: 'Elena', en: 'Liam, although the coastal road looks flat, the wind gets strong in the afternoon.', vi: 'Liam này, mặc dù cung đường ven biển trông bằng phẳng nhưng gió buổi chiều thổi rất mạnh.' },
      { speaker: 'Liam', en: 'Thanks for the advice! What safety requirement must every cyclist follow on the tour?', vi: 'Cảm ơn lời khuyên nhé! Mọi cua-rơ trong chuyến đi bắt buộc phải tuân thủ yêu cầu an toàn nào?' },
      { speaker: 'Elena', en: 'Everyone has to wear a certified helmet, and you mustn\'t ride without front lights after dusk.', vi: 'Mọi người đều phải đội mũ bảo hiểm đạt chuẩn, và tuyệt đối không được đạp xe thiếu đèn trước khi trời sập tối.' },
      { speaker: 'Liam', en: 'What will we do if a sudden storm hits the coast?', vi: 'Chúng ta sẽ làm gì nếu một cơn giông bất ngờ ập vào bờ biển?' },
      { speaker: 'Elena', en: 'Unless the weather clears quickly, we will take the support van as a safe alternative.', vi: 'Trừ khi thời tiết quang đãng lại nhanh chóng, nếu không chúng ta sẽ lên xe hỗ trợ làm phương án thay thế an toàn.' },
      { speaker: 'Liam', en: 'If I were the tour leader, I would check the radar forecast every two hours too!', vi: 'Nếu mình là trưởng đoàn, mình cũng sẽ kiểm tra dự báo radar mỗi hai tiếng một lần!' }
    ]
  },
  40: {
    titleVi: 'Tình huống: Phóng viên trao đổi tại lễ khánh thành khu bảo tồn di sản',
    lines: [
      { speaker: 'Nora', en: 'Excuse me! Has the ancient sanctuary finally been renovated for the anniversary exhibition?', vi: 'Xin lỗi anh! Khu thánh địa cổ kính cuối cùng đã được trùng tu xong cho triển lãm kỷ niệm rồi chứ ạ?' },
      { speaker: 'David', en: 'Yes, the main gate was restored last month, and forty stone statues have been preserved.', vi: 'Đúng vậy, cổng chính đã được phục dựng tháng trước và bốn mươi bức tượng đá đã được bảo tồn.' },
      { speaker: 'Nora', en: 'What did the lead archaeologist tell reporters at the press briefing?', vi: 'Nhà khảo cổ học trưởng đã chia sẻ gì với các phóng viên tại buổi họp báo thế anh?' },
      { speaker: 'David', en: 'She confirmed that the audio guide would be translated into six languages next week.', vi: 'Bà xác nhận rằng thuyết minh âm thanh sẽ được dịch sang sáu thứ tiếng vào tuần tới.' },
      { speaker: 'Nora', en: 'A visitor also asked whether the ceremony was being broadcast live online.', vi: 'Một du khách cũng hỏi liệu buổi lễ có đang được phát sóng trực tiếp trên mạng hay không.' },
      { speaker: 'David', en: 'It is! Remind your readers that entry tickets can be booked free of charge on our website.', vi: 'Có đấy! Nhờ cô nhắc độc giả rằng vé tham quan có thể được đặt miễn phí ngay trên trang web của chúng tôi.' }
    ]
  },
  50: {
    titleVi: 'Tình huống: Điều chỉnh lịch hẹn khi xe buýt gặp sự cố giờ cao điểm',
    lines: [
      { speaker: 'Claire', en: 'Hi Duc! Where are you? Our dental appointment starts in twenty minutes.', vi: 'Chào Đức! Cậu đang ở đâu thế? Lịch hẹn nha khoa của tụi mình sẽ bắt đầu sau hai mươi phút nữa.' },
      { speaker: 'Duc', en: 'I am sorry, Claire. Our shuttle broke down on the bridge, so traffic must be backed up for miles.', vi: 'Xin lỗi Claire nhé. Xe trung chuyển của tụi mình bị hỏng trên cầu, nên giao thông ắt hẳn đang ùn tắc hàng dặm.' },
      { speaker: 'Claire', en: 'Oh no! Should we call off the visit, or can you catch the metro instead?', vi: 'Ôi không! Tụi mình nên hủy buổi hẹn hay cậu có thể bắt tàu điện ngầm thay thế không?' },
      { speaker: 'Duc', en: 'Don\'t call it off! I am used to switching lines quickly, so I might still make it by 5 PM.', vi: 'Đừng hủy nhé! Mình đã quen chuyển tuyến nhanh rồi, nên có lẽ mình vẫn kịp tới trước 5 giờ chiều.' },
      { speaker: 'Claire', en: 'Great perseverance! At 5 PM I will be waiting for you right beside the clinic reception.', vi: 'Kiên trì tuyệt vời! Đúng 5 giờ chiều mình sẽ đang đợi cậu ngay cạnh quầy lễ tân phòng khám.' },
      { speaker: 'Duc', en: 'Thanks for keeping up with my hectic routine today. See you very soon!', vi: 'Cảm ơn cậu đã thông cảm cho lịch trình bận rộn hôm nay của mình. Gặp cậu ngay nhé!' }
    ]
  },
  60: {
    titleVi: 'Tình huống: Buổi phỏng vấn học bổng giao lưu song ngữ sau khi hoàn thành B1',
    lines: [
      { speaker: 'Ms. Ha', en: 'Congratulations on your B1 graduation, Tuấn! How has daily practice enriched your fluency?', vi: 'Chúc mừng lễ tốt nghiệp B1 của em, Tuấn! Việc luyện tập hằng ngày đã làm giàu sự trôi chảy của em thế nào?' },
      { speaker: 'Tuan', en: 'Thank you! I used to hesitate in conversations, but consistent dedication helped me overcome that fear.', vi: 'Em cảm ơn cô! Trước đây em từng ngập ngừng khi hội thoại, nhưng sự chuyên cần đều đặn đã giúp em vượt qua nỗi sợ đó.' },
      { speaker: 'Ms. Ha', en: 'What helped you accomplish the biggest improvement during this sixty-day journey?', vi: 'Điều gì đã giúp em đạt được sự tiến bộ lớn nhất trong hành trình sáu mươi ngày này?' },
      { speaker: 'Tuan', en: 'Instead of memorizing isolated rules, I learned to apply every grammar structure in real context.', vi: 'Thay vì học vẹt các quy tắc rời rạc, em học cách vận dụng từng cấu trúc ngữ pháp vào ngữ cảnh thực tế.' },
      { speaker: 'Ms. Ha', en: 'What an impressive mindset! Are you having your application portfolio reviewed this week?', vi: 'Một tư duy ấn tượng làm sao! Tuần này em có nhờ người rà soát hồ sơ ứng tuyển học bổng không?' },
      { speaker: 'Tuan', en: 'Yes, I got my mentor to check a few essays, and I am looking forward to becoming truly bilingual.', vi: 'Dạ có, em đã nhờ cố vấn kiểm tra vài bài luận, và em rất mong sớm trở thành người song ngữ thực thụ.' }
    ]
  },
  70: {
    titleVi: 'Tình huống: Nhìn lại bước ngoặt sự nghiệp trong buổi cố vấn khởi nghiệp',
    lines: [
      { speaker: 'Marcus', en: 'Looking back, leaving my corporate job in 2022 was a real watershed moment in my career.', vi: 'Nhìn lại thì việc rời công việc tập đoàn năm 2022 quả là một bước ngoặt thực sự trong sự nghiệp của tôi.' },
      { speaker: 'Linh', en: 'Had you already built a prototype before you resigned from the bank?', vi: 'Anh đã xây dựng sẵn bản thử nghiệm trước khi nộp đơn nghỉ việc ở ngân hàng chứ ạ?' },
      { speaker: 'Marcus', en: 'Fortunately, yes! My co-founder and I had been testing our logistics software for eight months.', vi: 'May mắn là rồi! Tôi và người đồng sáng lập đã thử nghiệm phần mềm hậu cần suốt tám tháng trước đó.' },
      { speaker: 'Linh', en: 'What would have happened if you had waited another year to launch?', vi: 'Điều gì sẽ xảy ra nếu khi ấy anh chần chừ thêm một năm nữa mới ra mắt?' },
      { speaker: 'Marcus', en: 'Had we hesitated, larger competitors would have captured the entire regional market.', vi: 'Giá như lúc đó chúng tôi do dự thì các đối thủ lớn hơn đã chiếm trọn thị trường khu vực rồi.' },
      { speaker: 'Linh', en: 'That decisive pivot clearly became the cornerstone achievement of your company!', vi: 'Cú chuyển hướng quyết đoán ấy rõ ràng đã trở thành thành tựu nền tảng của công ty anh!' }
    ]
  },
  80: {
    titleVi: 'Tình huống: Họp rút kinh nghiệm điều phối dự án sau đợt kiểm toán',
    lines: [
      { speaker: 'Sofia', en: 'Ethan, the quarterly audit took twice as long as expected. What went wrong last week?', vi: 'Ethan này, đợt kiểm toán quý mất gấp đôi thời gian dự kiến. Tuần trước đã xảy ra trục trặc gì vậy?' },
      { speaker: 'Ethan', en: 'I wish we had automated the invoice tracker earlier; manual checks slowed everyone down.', vi: 'Giá như chúng ta tự động hóa trình theo dõi hóa đơn sớm hơn; việc kiểm tra thủ công đã làm chậm mọi người.' },
      { speaker: 'Sofia', en: 'The interns looked exhausted on Friday. They must have worked late to reconcile those files.', vi: 'Các thực tập sinh trông kiệt sức vào thứ Sáu. Hẳn các bạn ấy đã phải làm muộn để đối soát đống hồ sơ đó.' },
      { speaker: 'Ethan', en: 'True, and honestly, I shouldn\'t have assigned three vendor reports on the same afternoon.', vi: 'Đúng vậy, và thực lòng tôi không nên giao cả ba báo cáo nhà cung cấp trong cùng một buổi chiều.' },
      { speaker: 'Sofia', en: 'At least you needn\'t have worried about client penalties; every figure was accurate.', vi: 'Ít nhất anh cũng không cần lo về khoản phạt từ khách hàng; mọi số liệu đều chuẩn xác.' },
      { speaker: 'Ethan', en: 'Still, it\'s high time we upgraded our workflow so the next sprint runs smoothly.', vi: 'Dù vậy, đã đến lúc chúng ta nâng cấp quy trình để chặng dự án tới vận hành trơn tru hơn.' }
    ]
  },
  90: {
    titleVi: 'Tình huống: Tọa đàm quy hoạch đô thị xanh và bảo tồn công trình cổ',
    lines: [
      { speaker: 'Dr. Patel', en: 'Have you read the urban charter under which historic districts receive solar grants?', vi: 'Cô đã đọc bản hiến chương đô thị mà theo đó các khu phố cổ nhận được tài trợ điện mặt trời chưa?' },
      { speaker: 'Hana', en: 'Yes! Six heritage libraries, four of which date back a century, have already been retrofitted.', vi: 'Rồi ạ! Sáu thư viện di sản, bốn trong số đó có tuổi đời một thế kỷ, đã được lắp đặt nâng cấp xong.' },
      { speaker: 'Dr. Patel', en: 'Designed to blend with clay tiles, the new rooftop panels barely alter the skyline.', vi: 'Được thiết kế hài hòa với ngói đất nung, các tấm pin mái nhà mới hầu như không làm thay đổi đường chân trời.' },
      { speaker: 'Hana', en: 'Residents living near the canal also noticed cleaner air within just three months.', vi: 'Cư dân sinh sống gần kênh đào cũng nhận thấy không khí trong lành hơn chỉ trong vòng ba tháng.' },
      { speaker: 'Dr. Patel', en: 'Having cut carbon emissions by thirty percent, the district won a sustainability award.', vi: 'Sau khi cắt giảm ba mươi phần trăm khí thải carbon, quận đã giành giải thưởng phát triển bền vững.' },
      { speaker: 'Hana', en: 'It proves that cities protecting their cultural roots can still lead clean innovation.', vi: 'Điều đó chứng minh các đô thị biết gìn giữ cội nguồn văn hóa vẫn có thể dẫn đầu đổi mới xanh.' }
    ]
  },
  100: {
    titleVi: 'Tình huống: Tham quan trung tâm điều hành y tế từ xa thông minh',
    lines: [
      { speaker: 'Lucas', en: 'By next December, our hospital network will have connected sixty rural clinics via satellite.', vi: 'Tính đến tháng Mười Hai tới, mạng lưới bệnh viện của chúng tôi sẽ kết nối xong sáu mươi trạm y tế xã qua vệ tinh.' },
      { speaker: 'Minh', en: 'Impressive! How long will your engineers have been training the diagnostic AI by then?', vi: 'Ấn tượng quá! Tính đến lúc đó các kỹ sư của anh sẽ huấn luyện AI chẩn đoán liên tục được bao lâu?' },
      { speaker: 'Lucas', en: 'They will have been refining the model for three years using anonymized clinical scans.', vi: 'Họ sẽ tinh chỉnh mô hình suốt ba năm ròng bằng các ảnh chụp lâm sàng đã ẩn danh.' },
      { speaker: 'Minh', en: 'Early screening is widely reported to have reduced emergency transfers by forty percent.', vi: 'Sàng lọc sớm được báo cáo rộng rãi là đã giúp giảm bốn mươi phần trăm ca chuyển viện khẩn cấp.' },
      { speaker: 'Lucas', en: 'Exactly, and we also get every mobile ultrasound unit calibrated twice a year.', vi: 'Chính xác, và chúng tôi cũng cho hiệu chuẩn định kỳ mọi thiết bị siêu âm lưu động hai lần mỗi năm.' },
      { speaker: 'Minh', en: 'Whenever an X-ray sensor needs replacing, local technicians can swap it in ten minutes.', vi: 'Bất cứ khi nào cảm biến X-quang cần thay mới, kỹ thuật viên tại chỗ đều có thể lắp đổi trong mười phút.' }
    ]
  },
  110: {
    titleVi: 'Tình huống: Thảo luận cải cách quản trị tại diễn đàn lãnh đạo trẻ',
    lines: [
      { speaker: 'Prof. Grant', en: 'What stood out most in today\'s policy panel was the envoy\'s calm negotiation style.', vi: 'Điều nổi bật nhất trong phiên thảo luận chính sách hôm nay là phong thái đàm phán điềm tĩnh của vị đặc phái viên.' },
      { speaker: 'Lan', en: 'I noticed she firmly denied making any secret concessions before the public hearing.', vi: 'Em để ý bà ấy kiên quyết phủ nhận việc đưa ra bất kỳ nhượng bộ ngầm nào trước phiên điều trần công khai.' },
      { speaker: 'Prof. Grant', en: 'Even more importantly, the committee insisted that every infrastructure bid be published online.', vi: 'Quan trọng hơn nữa, ủy ban khăng khăng yêu cầu mọi hồ sơ thầu hạ tầng phải được công bố trực tuyến.' },
      { speaker: 'Lan', en: 'It was that transparency clause that persuaded skeptical civic groups to back the treaty.', vi: 'Chính điều khoản minh bạch ấy đã thuyết phục các nhóm xã hội dân sự còn hoài nghi ủng hộ hiệp ước.' },
      { speaker: 'Prof. Grant', en: 'Indeed. Many citizens would rather officials disclosed budget risks early than hid them.', vi: 'Quả đúng vậy. Nhiều người dân thà rằng giới chức công khai rủi ro ngân sách từ sớm còn hơn che giấu.' },
      { speaker: 'Lan', en: 'It\'s high time municipal boards adopted the exact same accountability standard.', vi: 'Đã đến lúc các hội đồng thành phố áp dụng đúng chuẩn mực trách nhiệm giải trình đó.' }
    ]
  },
  120: {
    titleVi: 'Tình huống: Tổng kết chiến lược điều hành tại hội nghị khởi nghiệp công nghệ',
    lines: [
      { speaker: 'Clara', en: 'Seldom have I heard a keynote speech galvanize investors as powerfully as yours did today!', vi: 'Hiếm khi nào tôi được nghe một bài diễn văn chính truyền lửa cho giới đầu tư mạnh mẽ như bài của anh hôm nay!' },
      { speaker: 'Khoa', en: 'Thank you, Clara. Hardly had we unveiled the clean-grid battery when three utilities requested pilots.', vi: 'Cảm ơn Clara. Chúng tôi vừa mới ra mắt pin lưới điện sạch thì ba tập đoàn điện lực đã đề nghị chạy thử nghiệm.' },
      { speaker: 'Clara', en: 'Tough though the regulatory review was, your legal team navigated every compliance hurdle.', vi: 'Dù quá trình thẩm định pháp lý khắt khe đến mấy, đội ngũ luật của anh vẫn vượt qua mọi rào cản tuân thủ.' },
      { speaker: 'Khoa', en: 'Only after we shared independent safety logs did the ministry grant full certification.', vi: 'Chỉ sau khi chúng tôi chia sẻ nhật ký an toàn độc lập thì bộ mới cấp chứng nhận toàn diện.' },
      { speaker: 'Clara', en: 'Should your startup expand into Southeast Asia next quarter, our fund would gladly co-invest.', vi: 'Nếu quý tới công ty khởi nghiệp của anh mở rộng sang Đông Nam Á, quỹ chúng tôi rất sẵn lòng đồng đầu tư.' },
      { speaker: 'Khoa', en: 'Much as we value rapid growth, we will scale sustainably to protect product reliability.', vi: 'Dù rất coi trọng tăng trưởng nhanh, chúng tôi vẫn sẽ mở rộng bền vững để bảo vệ độ tin cậy của sản phẩm.' }
    ]
  },
  130: {
    titleVi: 'Tình huống: Phản biện phương pháp thống kê trong hội thảo xã hội học',
    lines: [
      { speaker: 'Dr. Chen', en: 'We double-blinded the household survey so as not to introduce interviewer bias.', vi: 'Chúng tôi làm mù đôi khảo sát hộ gia đình để tránh đưa thiên kiến của người phỏng vấn vào dữ liệu.' },
      { speaker: 'Mai', en: 'Seeing that urban housing costs rose sharply, did social mobility decline across your sample?', vi: 'Xét thấy chi phí nhà ở đô thị tăng vọt, liệu dịch chuyển xã hội có sụt giảm trong mẫu khảo sát không thưa tiến sĩ?' },
      { speaker: 'Dr. Chen', en: 'In metropolitan cores it slowed, whereas regional university towns recorded steady gains.', vi: 'Ở lõi đại đô thị thì chậm lại, trái lại các thị trấn đại học vùng ven lại ghi nhận mức tăng ổn định.' },
      { speaker: 'Mai', en: 'How did the underprivileged perform once tuition grants were expanded?', vi: 'Nhóm yếu thế đã đạt kết quả thế nào sau khi các gói trợ cấp học phí được mở rộng ạ?' },
      { speaker: 'Dr. Chen', en: 'The number of first-generation graduates was remarkable, and none of the six regions lagged behind.', vi: 'Số lượng sinh viên tốt nghiệp thế hệ đầu tiên rất ấn tượng, và không vùng nào trong sáu khu vực bị tụt lại.' },
      { speaker: 'Mai', en: 'That provides a great deal of empirical evidence for targeted scholarship policy.', vi: 'Điều đó cung cấp một lượng lớn bằng chứng thực nghiệm cho chính sách học bổng có trọng tâm.' }
    ]
  },
  140: {
    titleVi: 'Tình huống: Đánh giá an toàn bảo mật trước đợt chuyển đổi hạ tầng đám mây',
    lines: [
      { speaker: 'Victor', en: 'Over eighty percent of our archival data migration has been completed ahead of schedule.', vi: 'Hơn tám mươi phần trăm khối lượng di chuyển dữ liệu lưu trữ của chúng ta đã hoàn tất vượt tiến độ.' },
      { speaker: 'An', en: 'Neither the legacy payment gateway nor the new microservices are showing latency spikes.', vi: 'Cả cổng thanh toán cũ lẫn các vi dịch vụ mới đều không xuất hiện tình trạng tăng độ trễ đột biến.' },
      { speaker: 'Victor', en: 'The stricter our encryption handshake is, the fewer intrusion alerts the firewall logs.', vi: 'Cơ chế bắt tay mã hóa càng chặt chẽ thì tường lửa càng ghi nhận ít cảnh báo xâm nhập hơn.' },
      { speaker: 'An', en: 'One external contractor apologized for not having patched a test server before Friday.', vi: 'Một nhà thầu phụ đã xin lỗi vì đã không vá lỗi máy chủ thử nghiệm trước ngày thứ Sáu.' },
      { speaker: 'Victor', en: 'Fortunately, no customer records appear to have been exposed during that brief window.', vi: 'May mắn là không có hồ sơ khách hàng nào có dấu hiệu bị lộ trong khoảng thời gian ngắn đó.' },
      { speaker: 'An', en: 'Users definitely appreciate being protected by hardware keys rather than SMS codes.', vi: 'Người dùng chắc chắn đánh giá cao việc được bảo vệ bằng khóa phần cứng thay vì mã tin nhắn SMS.' }
    ]
  },
  150: {
    titleVi: 'Tình huống: Biên tập luận văn nghiên cứu liên ngành tại ban học thuật',
    lines: [
      { speaker: 'Elena', en: 'Your nominalization of key variables makes the abstract read with real academic precision.', vi: 'Cách bạn danh từ hóa các biến số chính giúp phần tóm tắt luận văn mang độ chuẩn xác học thuật thực sự.' },
      { speaker: 'Nam', en: 'Thank you! I used hedging verbs because longitudinal findings tend to vary across cohorts.', vi: 'Cảm ơn chị! Em dùng các động từ rào đón vì kết quả nghiên cứu dọc thường dao động giữa các nhóm mẫu.' },
      { speaker: 'Elena', en: 'Notwithstanding the small control group, the correlation remains highly plausible.', vi: 'Bất chấp nhóm đối chứng nhỏ, mối tương quan này vẫn có tính thuyết phục rất cao.' },
      { speaker: 'Nam', en: 'Look at Table 3: the retention rate of hybrid seminars exceeds that of lecture-only courses.', vi: 'Chị xem Bảng 3 này: tỷ lệ duy trì của hội thảo kết hợp vượt xa tỷ lệ của các khóa chỉ giảng thuyết trình.' },
      { speaker: 'Elena', en: 'Are raw anonymised transcripts archived on the faculty server? If so, cite the repository link.', vi: 'Bản gỡ băng thô ẩn danh có lưu trên máy chủ khoa không? Nếu có thì hãy trích dẫn liên kết kho lưu trữ nhé.' },
      { speaker: 'Nam', en: 'They are; consequently, independent reviewers can audit every coding decision we made.', vi: 'Dạ có; do đó các phản biện độc lập có thể kiểm chứng mọi quyết định mã hóa dữ liệu của nhóm.' }
    ]
  },
  160: {
    titleVi: 'Tình huống: Họp hội đồng thẩm định rủi ro tài chính và tuân thủ y sinh',
    lines: [
      { speaker: 'Director', en: 'Before approving the acquisition, did our analysts factor in cross-border regulatory costs?', vi: 'Trước khi phê duyệt thương vụ sáp nhập, chuyên viên phân tích đã tính đến chi phí pháp lý xuyên biên giới chưa?' },
      { speaker: 'Linh', en: 'Yes, compliance expenditure accounts for twelve percent of projected operating expenses.', vi: 'Dạ rồi, chi phí tuân thủ chiếm mười hai phần trăm chi phí vận hành dự kiến.' },
      { speaker: 'Director', en: 'Good. Every clinical lab in the network must strictly adhere to international biosafety rules.', vi: 'Tốt lắm. Mọi phòng thí nghiệm lâm sàng trong mạng lưới phải tuân thủ nghiêm ngặt quy chuẩn an toàn sinh học quốc tế.' },
      { speaker: 'Linh', en: 'Independent audits carried out last month allowed us to rule out cold-chain defects.', vi: 'Các đợt kiểm toán độc lập tiến hành tháng trước đã giúp chúng ta loại trừ khiếm khuyết chuỗi cung ứng lạnh.' },
      { speaker: 'Director', en: 'Did the board reach a consensus on phasing out the unprofitable retail division?', vi: 'Hội đồng quản trị đã đạt được đồng thuận về việc thu hẹp dần mảng bán lẻ kém hiệu quả chưa?' },
      { speaker: 'Linh', en: 'Unanimously! Spinning off that unit will allocate resources to breakthroughs with grit and tenacity.', vi: 'Đồng thuận tuyệt đối ạ! Tách riêng mảng đó sẽ giúp phân bổ nguồn lực cho các đột phá với sự bền bỉ cao nhất.' }
    ]
  },
  170: {
    titleVi: 'Tình huống: Bàn tròn tổng biên tập về đạo đức báo chí và minh bạch dữ liệu',
    lines: [
      { speaker: 'Hannah', en: 'The leaked tax files are merely the tip of the iceberg in our cross-border investigation.', vi: 'Hồ sơ thuế bị rò rỉ mới chỉ là phần nổi của tảng băng chìm trong cuộc điều tra xuyên biên giới của chúng ta.' },
      { speaker: 'Khoa', en: 'By and large, automated verification tools outperformed manual screening on large registries.', vi: 'Nhìn chung, các công cụ xác minh tự động đã vượt trội hơn hẳn khâu rà soát thủ công trên các bộ dữ liệu lớn.' },
      { speaker: 'Hannah', en: 'Still, rushing to publish unverified claims would be counterproductive to public trust.', vi: 'Dù vậy, vội vã đăng tải các cáo buộc chưa kiểm chứng sẽ gây phản tác dụng đối với niềm tin công chúng.' },
      { speaker: 'Khoa', en: 'Agreed. Our ombudsman\'s mandate is to ascertain facts, rectify errors, and uphold impartiality.', vi: 'Đồng ý. Sứ mệnh của ban thanh tra báo chí là xác minh sự thật, đính chính sai sót và giữ vững tính khách quan.' },
      { speaker: 'Hannah', en: 'Have legal counsel reviewed the legislative enactment prior to tomorrow\'s print deadline?', vi: 'Cố vấn pháp lý đã rà soát đạo luật mới ban hành trước hạn chót in báo ngày mai chưa?' },
      { speaker: 'Khoa', en: 'Yes, every citation was cross-checked so our report remains accurate, balanced, and fair.', vi: 'Rồi, mọi trích dẫn đều được kiểm chứng chéo để bài phóng sự luôn chính xác, cân đối và công tâm.' }
    ]
  },
  180: {
    titleVi: 'Tình huống: Tọa đàm công dân toàn cầu chúc mừng hoàn thành lộ trình 180 ngày A1–B2',
    lines: [
      { speaker: 'Dr. Evelyn', en: 'Congratulations on completing the 180-day journey! How has your relationship with English evolved?', vi: 'Chúc mừng bạn hoàn thành hành trình 180 ngày! Mối gắn kết của bạn với tiếng Anh đã chuyển mình thế nào?' },
      { speaker: 'Minh', en: 'Not only does B2 mastery sharpen academic writing, but it also opens global research dialogues.', vi: 'Làm chủ trình độ B2 không chỉ mài sắc kỹ năng viết học thuật mà còn mở ra các đối thoại nghiên cứu toàn cầu.' },
      { speaker: 'Dr. Evelyn', en: 'Over the past six months, consistent spaced review has built lasting syntactic fluency, hasn\'t it?', vi: 'Suốt sáu tháng qua, việc ôn tập giãn cách đều đặn đã xây dựng sự trôi chảy cú pháp bền vững, phải không?' },
      { speaker: 'Minh', en: 'Absolutely. Complex articles, which once felt daunting, now read like clear logical arguments.', vi: 'Chắc chắn rồi ạ. Những bài báo học thuật phức tạp từng gây choáng ngợp giờ đọc rõ ràng như các lập luận logic.' },
      { speaker: 'Dr. Evelyn', en: 'Rigorous though self-study can be, daily curiosity turns discipline into a lifelong habit.', vi: 'Dù việc tự học có khắt khe đến đâu, sự tò mò mỗi ngày sẽ biến kỷ luật thành thói quen suốt đời.' },
      { speaker: 'Minh', en: 'Thank you! Armed with this lexical repertoire, I am ready to read, collaborate, and keep growing.', vi: 'Em cảm ơn cô! Với hành trang từ vựng và cú pháp này, em đã sẵn sàng đọc sâu, hợp tác và tiếp tục vươn xa.' }
    ]
  }
};

const EXPANDED_ODD_DIALOGUES = {
  11: {
    titleVi: 'Tình huống: Trò chuyện về sở thích cuối tuần và thói quen giải trí',
    lines: [
      { speaker: 'Lan', en: 'What do you fancy doing in your leisure time this weekend, Minh?', vi: 'Cậu thích làm gì vào thời gian rảnh cuối tuần này thế Minh?' },
      { speaker: 'Minh', en: 'I adore playing football outdoors, but it is going to rain, so I don\'t mind staying home.', vi: 'Mình cực thích đá bóng ngoài trời, nhưng trời sắp mưa nên mình không ngại ở nhà đâu.' },
      { speaker: 'Lan', en: 'Are you still keen on doing DIY projects with your younger brother?', vi: 'Cậu vẫn còn hứng thú tự làm đồ thủ công DIY cùng em trai chứ?' },
      { speaker: 'Minh', en: 'Yes! He used to be addicted to surfing the net, now he is hooked on building wooden models.', vi: 'Có chứ! Trước em ấy nghiện lướt mạng, giờ lại mê lắp ráp mô hình gỗ rồi.' },
      { speaker: 'Lan', en: 'Haha, I detest staying indoors all day. Would you like to watch a comedy at the cinema tonight?', vi: 'Haha, mình ghét ở rịt trong nhà cả ngày lắm. Tối nay cậu có muốn đi xem phim hài ở rạp không?' },
      { speaker: 'Minh', en: 'I would love to go! Let\'s invite Mai too because she is crazy about comedies.', vi: 'Mình rất muốn đi! Rủ thêm Mai nữa nhé vì cậu ấy mê phim hài lắm.' }
    ]
  },
  13: {
    titleVi: 'Tình huống: So sánh trải nghiệm sống giữa đô thị hiện đại và vùng quê',
    lines: [
      { speaker: 'Tom', en: 'I think living in a modern urban area is more convenient than living in the countryside.', vi: 'Mình nghĩ sống ở khu đô thị hiện đại thuận tiện hơn sống ở nông thôn.' },
      { speaker: 'Anna', en: 'Why do you think so? Downtown streets are much more crowded, noisier, and more polluted.', vi: 'Sao cậu nghĩ vậy? Đường phố trung tâm đông đúc hơn nhiều, lại ồn ào và ô nhiễm hơn nữa.' },
      { speaker: 'Tom', en: 'True, the cost of living is higher, but public transport is faster and hospitals are closer.', vi: 'Đúng là chi phí sinh hoạt cao hơn, nhưng giao thông công cộng nhanh hơn và bệnh viện cũng gần hơn.' },
      { speaker: 'Anna', en: 'My grandparents\' rural village has more spacious gardens and much more affordable fresh food.', vi: 'Làng quê của ông bà mình có sân vườn rộng rãi hơn và thực phẩm tươi giá phải chăng hơn nhiều.' },
      { speaker: 'Tom', en: 'Are local people there friendlier than neighbors in big apartment blocks?', vi: 'Người dân địa phương ở đó có thân thiện hơn hàng xóm trong các khu chung cư lớn không?' },
      { speaker: 'Anna', en: 'Definitely! They are the most generous and hard-working people I have ever met.', vi: 'Chắc chắn rồi! Họ là những người hào phóng và chăm chỉ nhất mà mình từng gặp.' }
    ]
  },
  15: {
    titleVi: 'Tình huống: Tìm hiểu nghi thức sum họp và truyền thống văn hóa Việt Nam',
    lines: [
      { speaker: 'Nam', en: 'What is a meaningful family custom during Tet in Vietnam, Lan?', vi: 'Phong tục gia đình ý nghĩa trong dịp Tết ở Việt Nam là gì thế Lan?' },
      { speaker: 'Lan', en: 'It is the ritual of worshiping our ancestors. Almost every home prepares an altar carefully.', vi: 'Đó là nghi thức thờ cúng tổ tiên. Hầu như gia đình nào cũng chuẩn bị một bàn thờ thật chu đáo.' },
      { speaker: 'Nam', en: 'What offerings do families usually place on the altar?', vi: 'Các gia đình thường bày lễ vật gì lên trên bàn thờ?' },
      { speaker: 'Lan', en: 'We light incense and arrange a five-fruit tray and fresh flowers to show deep respect.', vi: 'Chúng mình thắp hương, bày mâm ngũ quả và hoa tươi để thể hiện lòng thành kính sâu sắc.' },
      { speaker: 'Nam', en: 'Do children also carry a lantern or listen to a traditional musical instrument at the ceremony?', vi: 'Trẻ em có rước đèn lồng hay nghe nhạc cụ truyền thống tại buổi lễ không?' },
      { speaker: 'Lan', en: 'Yes! Evening family reunions bring everyone together across the whole country.', vi: 'Có chứ! Bữa cơm đoàn tụ buổi tối gắn kết mọi thành viên trên khắp cả nước.' }
    ]
  },
  17: {
    titleVi: 'Tình huống: Hẹn nhau tham gia lễ hội văn hóa cuối tuần',
    lines: [
      { speaker: 'John', en: 'You received the invitation to the Lantern Festival, didn\'t you, Hoa?', vi: 'Cậu đã nhận được giấy mời dự Lễ hội Đèn lồng rồi, phải không Hoa?' },
      { speaker: 'Hoa', en: 'Yes, I sent my confirmation this morning! It is the biggest festival here, isn\'t it?', vi: 'Đúng rồi, sáng nay mình vừa gửi xác nhận xong! Đó là lễ hội lớn nhất ở đây, phải không?' },
      { speaker: 'John', en: 'How often does the street parade take place along the river?', vi: 'Cuộc diễu hành đường phố ven sông diễn ra bao lâu một lần thế?' },
      { speaker: 'Hoa', en: 'Once a year! Thousands of festival-goers gather early to watch the fireworks.', vi: 'Mỗi năm một lần! Hàng nghìn người trẩy hội tụ tập từ sớm để xem pháo hoa.' },
      { speaker: 'John', en: 'How far is the craft market from the main stage? I want to buy a souvenir.', vi: 'Chợ thủ công cách sân khấu chính bao xa nhỉ? Mình muốn mua một món quà lưu niệm.' },
      { speaker: 'Hoa', en: 'Only five minutes on foot. Let\'s participate in the folk games together, shall we?', vi: 'Chỉ năm phút đi bộ thôi. Tụi mình cùng tham gia các trò chơi dân gian nhé, được không?' }
    ]
  },
  21: {
    titleVi: 'Tình huống: Chia sẻ lý do trễ xe buýt và cách khắc phục',
    lines: [
      { speaker: 'Nam', en: 'Why were you late for our group study this morning, Mai?', vi: 'Sao sáng nay cậu đến buổi học nhóm của tụi mình muộn thế Mai?' },
      { speaker: 'Mai', en: 'My alarm didn\'t ring because the battery died overnight, so I missed the first bus.', vi: 'Đồng hồ báo thức không kêu vì hết pin qua đêm, vì vậy mình bị lỡ chuyến xe buýt đầu tiên.' },
      { speaker: 'Nam', en: 'Oh no! Although it was raining heavily, our club still started on schedule.', vi: 'Ôi! Mặc dù trời mưa rất to, câu lạc bộ của tụi mình vẫn bắt đầu đúng giờ.' },
      { speaker: 'Mai', en: 'I wanted to book a taxi, but every driver was busy; therefore, I walked here.', vi: 'Mình muốn đặt taxi nhưng tài xế nào cũng bận; do đó mình đã đi bộ tới đây.' },
      { speaker: 'Nam', en: 'You must be tired! Would you like warm ginger tea or hot cocoa first?', vi: 'Hẳn cậu mệt lắm! Cậu muốn uống trà gừng ấm hay ca cao nóng trước?' },
      { speaker: 'Mai', en: 'Ginger tea, please! Set a backup phone alarm tonight; otherwise, you might oversleep too.', vi: 'Cho mình trà gừng nhé! Tối nay nhớ đặt báo thức dự phòng trên điện thoại, nếu không cậu cũng dễ ngủ quên đấy.' }
    ]
  },
  23: {
    titleVi: 'Tình huống: Nhắc nhở quy định an toàn và giữ sức khỏe trước kỳ thi',
    lines: [
      { speaker: 'Tom', en: 'I am so nervous, Anna. I feel I must study all night for tomorrow\'s driving test.', vi: 'Mình lo quá Anna ơi. Mình cảm thấy phải thức học cả đêm cho bài thi lái xe ngày mai.' },
      { speaker: 'Anna', en: 'Here is my advice: you shouldn\'t stay up too late because focus requires rest.', vi: 'Lời khuyên của mình đây: cậu không nên thức quá khuya vì sự tập trung rất cần nghỉ ngơi.' },
      { speaker: 'Tom', en: 'Which traffic regulation do examiners check most strictly during the road test?', vi: 'Quy định giao thông nào được giám khảo kiểm tra nghiêm ngặt nhất trong phần thi đường trường?' },
      { speaker: 'Anna', en: 'Drivers have to fasten their seatbelt immediately, and motorbike riders must wear a helmet.', vi: 'Tài xế ô tô phải thắt dây an toàn ngay lập tức, còn người đi xe máy bắt buộc phải đội mũ bảo hiểm.' },
      { speaker: 'Tom', en: 'Right, and we mustn\'t check our phones while the vehicle is moving.', vi: 'Đúng rồi, và chúng ta bị cấm xem điện thoại khi phương tiện đang di chuyển.' },
      { speaker: 'Anna', en: 'Exactly! Plus, you don\'t have to bring paper forms tomorrow because registration is digital.', vi: 'Chính xác! Hơn nữa, ngày mai cậu không cần mang biểu mẫu giấy vì khâu đăng ký đã số hóa rồi.' }
    ]
  },
  25: {
    titleVi: 'Tình huống: Lên kế hoạch dã ngoại xanh và dự phòng thời tiết',
    lines: [
      { speaker: 'Mary', en: 'What will happen to our eco-camp if the weather is sunny tomorrow, John?', vi: 'Chuyến cắm trại xanh của tụi mình sẽ diễn ra thế nào nếu ngày mai trời nắng đẹp hả John?' },
      { speaker: 'John', en: 'If the sky is clear, we will clean the trail and protect young trees near the stream.', vi: 'Nếu trời quang đãng, tụi mình sẽ dọn đường mòn và bảo vệ cây non ven suối.' },
      { speaker: 'Mary', en: 'Visitors must not leave trash behind; if people pollute the stream, fish won\'t survive.', vi: 'Du khách không được xả rác; nếu con người làm ô nhiễm dòng suối thì cá sẽ không sống nổi.' },
      { speaker: 'John', en: 'Agreed! Unless everyone follows the park warning signs, we will lose this clean nature spot.', vi: 'Đồng ý! Trừ khi mọi người tuân thủ biển cảnh báo của công viên, nếu không ta sẽ đánh mất điểm thiên nhiên sạch này.' },
      { speaker: 'Mary', en: 'And what will we do if it rains heavily in the afternoon?', vi: 'Thế tụi mình sẽ làm gì nếu buổi chiều trời đổ mưa lớn?' },
      { speaker: 'John', en: 'I promise that if it rains, we will host our recycling workshop inside the visitor center!', vi: 'Mình hứa nếu trời mưa, tụi mình sẽ tổ chức buổi hướng dẫn tái chế ngay trong trung tâm du khách!' }
    ]
  },
  27: {
    titleVi: 'Tình huống: Tưởng tượng những ước mơ thú vị với câu điều kiện Loại 2',
    lines: [
      { speaker: 'Linda', en: 'Imagine this, Peter: what would you do first if you won the lottery and became a billionaire?', vi: 'Tưởng tượng nhé Peter: cậu sẽ làm gì đầu tiên nếu trúng xổ số và trở thành tỷ phú?' },
      { speaker: 'Peter', en: 'If I had millions of dollars, I wouldn\'t buy a luxury yacht or a huge mansion.', vi: 'Nếu có hàng triệu đô la, mình sẽ không mua du thuyền sang trọng hay biệt thự khổng lồ đâu.' },
      { speaker: 'Linda', en: 'Really? If I were in your shoes, I would travel to every continent with my family!', vi: 'Thật sao? Nếu mình ở vị trí của cậu, mình sẽ đi du lịch khắp các châu lục cùng gia đình!' },
      { speaker: 'Peter', en: 'I would love to travel too, and I would set up an education charity for rural students.', vi: 'Mình cũng thích đi du lịch, và mình sẽ thành lập một quỹ từ thiện giáo dục cho học sinh vùng xa.' },
      { speaker: 'Linda', en: 'What if you could choose one superpower or dream job for a single week?', vi: 'Thế nếu cậu được chọn một siêu năng lực hoặc nghề nghiệp mơ ước trong một tuần thì sao?' },
      { speaker: 'Peter', en: 'If I became an astronaut, I would float in zero gravity and photograph Earth from orbit!', vi: 'Nếu trở thành phi hành gia, mình sẽ lơ lửng trong môi trường không trọng lực và chụp ảnh Trái Đất từ quỹ đạo!' }
    ]
  },
  41: {
    titleVi: 'Tình huống: Trao đổi lịch trình hội thảo công nghệ và chuyến đi Đà Nẵng',
    lines: [
      { speaker: 'Mai', en: 'Have you finalized the itinerary for your Da Nang conference next Monday, Nam?', vi: 'Cậu đã chốt lịch trình chuyến dự hội thảo Đà Nẵng thứ Hai tuần tới chưa Nam?' },
      { speaker: 'Nam', en: 'Yes! Our high-speed train departs at 7 AM, so at this time next Monday we will be commuting along the coast.', vi: 'Rồi! Tàu cao tốc khởi hành lúc 7 giờ sáng, nên vào giờ này thứ Hai tới tụi mình sẽ đang di chuyển dọc bờ biển.' },
      { speaker: 'Mai', en: 'What will you be doing on Tuesday morning while the tech expo is in progress?', vi: 'Sáng thứ Ba cậu sẽ đang làm gì trong lúc triển lãm công nghệ đang diễn ra?' },
      { speaker: 'Nam', en: 'At 10 AM I will be presenting our autonomous shuttle demo; meanwhile, Linh will be rehearsing Q&A.', vi: 'Lúc 10 giờ sáng mình sẽ đang thuyết trình bản thử nghiệm xe tự hành; trong lúc đó Linh sẽ đang tập dượt phần hỏi đáp.' },
      { speaker: 'Mai', en: 'Will you have any free time to sunbathe or stroll by My Khe Beach?', vi: 'Mọi người có chút thời gian rảnh nào để tắm nắng hay đi dạo bên biển Mỹ Khê không?' },
      { speaker: 'Nam', en: 'Definitely! After attending the closing panel at 4 PM, we will be strolling along the beach at sunset.', vi: 'Chắc chắn có! Sau khi tham dự phiên bế mạc lúc 4 giờ chiều, tụi mình sẽ đang đi dạo dọc bãi biển lúc hoàng hôn.' }
    ]
  },
  43: {
    titleVi: 'Tình huống: Suy luận chủ nhân chiếc ba lô và bàn về khả năng sự sống trên Sao Hỏa',
    lines: [
      { speaker: 'Lan', en: 'Look, Khoa! Someone left an astronomy backpack here. Let\'s use deduction from each clue!', vi: 'Nhìn này Khoa! Ai đó để quên chiếc ba lô thiên văn ở đây. Hãy suy luận từ từng manh mối xem!' },
      { speaker: 'Khoa', en: 'Could it belong to Minh? No, it can\'t be his without a doubt because he went home early.', vi: 'Liệu có phải của Minh không? Không, chắc chắn không thể là của cậu ấy vì cậu ấy đã về sớm rồi.' },
      { speaker: 'Lan', en: 'Look at this essay inside: "Is Mars habitable despite weak gravity, or is alien life a real possibility?"', vi: 'Xem bài luận bên trong này: "Liệu Sao Hỏa có thể sinh sống được bất chấp trọng lực yếu, hay sự sống ngoài hành tinh là khả năng có thật?"' },
      { speaker: 'Khoa', en: 'You can\'t be joking! Only Mai writes space essays, so this backpack must be hers.', vi: 'Cậu không đùa đấy chứ! Chỉ có Mai mới viết luận vũ trụ, nên chiếc ba lô này ắt hẳn là của cậu ấy.' },
      { speaker: 'Lan', en: 'She worked through lunch on the telescope project, so she must feel exhausted right now.', vi: 'Cậu ấy làm dự án kính thiên văn xuyên trưa, nên hẳn lúc này đang kiệt sức lắm.' },
      { speaker: 'Khoa', en: 'I am uncertain if her bus had a delay, so she might still be waiting near the library!', vi: 'Mình không chắc xe buýt của cậu ấy có bị trễ không, nên có lẽ cậu ấy vẫn đang đợi gần thư viện đấy!' }
    ]
  },
  57: {
    titleVi: 'Tình huống: Sửa sang nhà cửa và chuẩn bị trang phục trước dịp lễ lớn',
    lines: [
      { speaker: 'Nam', en: 'Your living room looks brand new, Mai! Did your parents redecorate it themselves?', vi: 'Phòng khách nhà cậu trông như mới tinh vậy Mai! Bố mẹ cậu tự trang trí lại đấy à?' },
      { speaker: 'Mai', en: 'No, we had the walls redecorated last week, and Dad had an electrician repair the ceiling lights.', vi: 'Không, tuần trước nhà mình thuê thợ sơn sửa lại tường, và bố đã nhờ thợ điện sửa hệ thống đèn trần.' },
      { speaker: 'Nam', en: 'What about the kitchen tap and the family car?', vi: 'Thế còn vòi nước bếp và xe ô tô của gia đình thì sao?' },
      { speaker: 'Mai', en: 'Mom got a plumber to fix the sink, and she had the mechanic service our car yesterday.', vi: 'Mẹ đã nhờ thợ ống nước sửa bồn rửa, và hôm qua mẹ cũng mang xe ra gara để thợ máy bảo dưỡng định kỳ.' },
      { speaker: 'Nam', en: 'Haha, did your parents make you clean the balcony, or did they allow you to go out?', vi: 'Haha, bố mẹ có bắt cậu dọn ban công không, hay cho phép cậu ra ngoài chuẩn bị đồ lễ?' },
      { speaker: 'Mai', en: 'After I tidied my desk, Mom let me visit the hairdresser and get my winter coat dry-cleaned at the tailor\'s!', vi: 'Sau khi mình dọn bàn học, mẹ đã cho mình đi tiệm làm tóc và mang áo khoác mùa đông đi giặt khô ở hiệu may!' }
    ]
  }
};

/* ==========================================================================
 * 7. Surgical Prompt Context Weaving on Early S1-S4 Odd Lessons (0 Answer Changes!)
 * ========================================================================== */

const ODD_PROMPT_CONTEXT_WEAVES = {
  // Day 1: weave 'harvest time' (leisure activities already matched via plural stemmer)
  q_94a67ad2: { q: 'My father ___ to work early every day, especially during harvest time.' },
  // Day 3: weave custom, tradition, typhoon, rescue worker, evacuate, flood, landslide, shelter
  q_307c555b: { q: 'While the rescue worker ___ toward the emergency shelter, he found a lost puppy.' },
  q_fb82ba58: { q: 'Villagers were preparing to evacuate when the typhoon and heavy rain ___.' },
  q_cd98bdd3: { q: 'She ___ a book about local customs and traditions when the lights went out.' },
  q_98e17e6d: { sentence: 'He ___ (drive) past the flood and landslide warning sign when it started to rain heavily.' },
  // Day 5: weave single-use plastic, carbon footprint, artificial intelligence, evidence, volunteer
  q_fbe821ea: { q: 'We have decided to recycle single-use plastic to cut our carbon footprint. We ___ use plastic bags anymore.' },
  q_3b6efbc5: { q: 'With artificial intelligence advancing fast, I think people ___ on Mars in 2080.' },
  q_cc4de735: { q: '___ you join our green cleanup as a volunteer next Saturday?' },
  q_72d78144: { q: 'Look at those dark clouds as clear evidence! It ___ rain.' },
  // Day 7: weave bargain, convenience store, video conference, duration, online shopping
  q_b777a96a: { q: 'She has worked at that convenience store ___ a duration of 3 years.' },
  q_78dc30d9: { q: 'I haven\'t completed my online shopping order ___.' },
  q_eb2194df: { q: 'After the video conference, she ___ already ___ her report.' },
  q_386817da: { sentence: 'He has just ___ (buy) a great bargain with a discount voucher.' },
  // Day 13: weave convenient, spacious, crowded, noisy, polluted
  q_dc333e68: { q: 'A spacious house in the countryside is ___ than a crowded flat in a noisy, polluted city.' },
  q_d4610f4c: { sentence: 'Good health in a convenient neighborhood is ___ (important) than money.' },
  // Day 15: weave incense, ritual, respect, offering, altar, reunion
  q_b07397a6: { q: 'Do you see ___ incense and fruit offering on the family altar?' },
  q_acf0b133: { q: 'Our family reunion ritual lasted for ___ hour.' },
  q_fc0710a0: { sentence: 'She is reading ___ (a/an/the) interesting story about showing respect to elders.' },
  // Day 17: weave communicate, interact, invitation, participate, gather, festival, souvenir, confirmation
  q_84adca8a: { q: '___ do you participate in the local festival? - Twice a year.' },
  q_43f4f4b7: { q: '___ sent you this festival invitation? - Taylor Swift.' },
  q_4de11c68: { q: 'You like buying a souvenir when traveling, ___?' },
  q_4530e570: { q: 'She didn\'t receive the confirmation email yesterday, ___?' },
  q_47ef8bb9: { sentence: '___ (What/Who) did you interact with at the party? - I met Tom.' },
  q_29ded34a: { sentence: 'He communicates in English very well, ___ he?' },
  q_01636d5c: { sentence: 'We are gathering at the main gate, ___ we?' },
  // Day 21: weave however, therefore
  q_fdcfd08a: { q: 'However, I wanted to buy a new car, ___ I didn\'t have enough money.' },
  q_ae4301c1: { sentence: 'My alarm failed; therefore, I missed the bus, ___ I was late for school.' },
  // Day 25: weave promise, pollute
  q_242445ee: { q: 'If factories pollute the river and it ___, we will not go swimming.' },
  q_85ebc48c: { sentence: 'If she ___ (call) me, I promise I will tell her the truth.' },
  // Day 27: weave imagine, billionaire, mansion
  q_884fc0cf: { q: 'Imagine this: if I ___ a million dollars like a billionaire, I would buy a yacht and a mansion.' },
  // Day 33: weave install, approve
  q_3d53ccc9: { q: 'After the budget was approved, three new solar stations ___ and installed in our province since last year.' },
  // Day 35: weave mention, explain, inform, reply, complain, admit
  q_07f46ec8: { q: 'In her reply, she mentioned that she ___ very fond of traditional music.' },
  q_e8948788: { q: 'After he explained the schedule, he ___ me that he couldn\'t attend the conference that night.' },
  q_fcc93333: { q: 'Peter complained and admitted, "I don\'t like horror movies." → Peter said he ___ horror movies.' },
  q_7864dc66: { sentence: 'He informed us and said that he ___ (want) to apply for a scholarship.' },
  // Day 37: weave inquire, wonder, candidate, curious, questionnaire, survey
  q_00fcbaab: { q: 'During the survey, a curious student wondered and asked me ___ I liked science fiction movies.' },
  q_f7f8cbf9: { q: 'After completing the questionnaire, they inquired and wanted to know what time the museum ___.' },
  q_baf59b68: { sentence: 'The interviewer asked the candidate why she ___ (want) that job.' },
  // Day 41: weave meanwhile, in progress, attend, commute
  q_787b4c46: { q: 'Meanwhile, students ___ electric buses to commute to school at this time next year.' },
  q_308cb9d0: { sentence: 'At 9 o\'clock tomorrow morning, the workshop will be in progress and I ___ (sit) in the hall to attend it.' },
  // Day 43: weave uncertain, possibility, alien, habitable, gravity
  q_c4cf2a87: { sentence: 'Scientists are uncertain, yet with gravity and water there is a possibility of alien life on a habitable world. → There ___ (might / must) be life on other planets.' },
  // Day 45: weave accustomed, adapt, childhood, barefoot
  q_1a5c5936: { q: 'During our childhood in the countryside, we used to run barefoot and ___ swimming in the river.' },
  q_6c005f82: { q: 'To adapt and become accustomed to British traffic, it took her a few weeks to get used to ___ on the left.' },
  // Day 51: weave consider, deny, refuse
  q_9893a81a: { q: 'After they considered every clause for two hours, they finally decided ___ the contract.' },
  q_127d99df: { q: 'He stopped trying to deny his mistake and admitted ___ the vase while cleaning.' },
  q_c06e4da0: { sentence: 'Do not deny the deadline or refuse feedback; have you finished ___ (write) your English essay yet?' },
  // Day 55: weave magnificent, breathtaking, gracefully, midnight, dawn
  q_f07e6dd0: { q: 'From midnight until dawn, the stars shine brightly over the magnificent valley ___ night.' },
  q_017f0aa1: { q: 'The dancers moved gracefully; ___ a breathtaking performance they gave last night!' }
};

/* ==========================================================================
 * 8. Verified 2k-1 Grammar-Matched 90-Day -> 180-Day Reference Remapper
 * ========================================================================== */

// Verified Base-Day k (30..88) -> 180-Day Odd Day (2k - 1) topic keywords
const VERIFIED_BASE_DAY_MAP = {
  30: 59, 31: 61, 32: 63, 33: 65, 34: 67, 35: 69,
  36: 71, 37: 73, 38: 75, 39: 77, 40: 79,
  41: 81, 42: 83, 43: 85, 44: 87, 45: 89,
  46: 91, 47: 93, 48: 95, 49: 97, 50: 99,
  51: 101, 52: 103, 53: 105, 54: 107, 55: 109,
  56: 111, 57: 113, 58: 115, 59: 117, 60: 119,
  61: 121, 62: 123, 63: 125, 64: 127, 65: 129,
  66: 131, 67: 133, 68: 135, 69: 137, 70: 139,
  71: 141, 72: 143, 73: 145, 74: 147, 75: 149,
  76: 151, 77: 153, 78: 155, 79: 157, 80: 159,
  81: 161, 82: 163, 83: 165, 84: 167, 85: 169,
  86: 171, 87: 173, 88: 175, 89: 177, 90: 179
};

function remapRangeToken(prefix, k1, sep, k2, currentDay) {
  const n1 = Number(k1);
  const n2 = Number(k2);
  // Already-converted 180-day ranges (e.g. Ngày 61–68 on Day 69, Days 1–60 on Day 59, Days 1–180)
  if (
    n2 === currentDay - 1 ||
    n2 === currentDay - 2 ||
    (n1 === 1 && (n2 === 60 || n2 === 180)) ||
    n2 > 90
  ) {
    return `${prefix} ${k1}${sep}${k2}`;
  }
  if (VERIFIED_BASE_DAY_MAP[n1] && VERIFIED_BASE_DAY_MAP[n2]) {
    const m1 = VERIFIED_BASE_DAY_MAP[n1];
    // If n2 was an exam base day (e.g. 35, 40, 45, 50, 90), map to its Odd exam day (or 180 for full course 90)
    const m2 = (n2 === 90) ? 180 : VERIFIED_BASE_DAY_MAP[n2];
    if (m1 <= currentDay) {
      const viWord = /^NGÀY$/.test(prefix) ? 'NGÀY' : (/^Days?$/i.test(prefix) ? (prefix[0] === 'd' ? 'days' : 'Days') : 'Ngày');
      return `${viWord} ${m1}–${m2}`;
    }
  }
  return `${prefix} ${k1}${sep}${k2}`;
}

function remapOddStaleText(str, currentDay, remapLog, fieldLabel) {
  if (typeof str !== 'string' || !str) return str;
  let out = fixForeignGlitches(str);

  // 1. Graduation & Stage-boundary special phrases
  const beforeGrad = out;
  out = out
    .replace(/30-DAY GRAMMAR MASTER SHEET/g, '60-DAY GRAMMAR MASTER SHEET')
    .replace(/Your 30-day dedication/g, 'Your 60-day dedication')
    .replace(/your 30-day English roadmap/g, 'your 60-day B1 English roadmap')
    .replace(/finish the 30-day course/g, 'finish the 60-day B1 course')
    .replace(/TỔNG Đúc KẾT LỘ TRÌNH 90 NGÀY/gi, 'TỔNG ĐÚC KẾT LỘ TRÌNH 180 NGÀY')
    .replace(/lộ trình 90 ngày/gi, 'lộ trình 180 ngày')
    .replace(/cán đích Ngày 90!/gi, 'cán đích chặng cuối Ngày 179–180!')
    .replace(/completing Day 90!/gi, 'completing the 180-Day Journey!')
    .replace(/this ninety-day curriculum/gi, 'this 180-day curriculum')
    .replace(/the ninety-day curriculum/gi, 'the 180-day curriculum')
    .replace(/for ninety consecutive days/gi, 'for 180 consecutive days')
    .replace(/all ninety lessons of the A1 to B2 roadmap/gi, 'all 180 days of the A1 to B2 roadmap')
    .replace(/TOÀN KHÓA 31–50/g, 'CỤM CHẶNG 61–98')
    .replace(/cán đích Ngày 50 \(Hoàn thành Chặng 5 B1\+\)/g, 'cán đích Ngày 99 (Kiểm tra Cột mốc Chặng 5.4)');

  if (currentDay === 59) {
    out = out.replace(/đi tới Ngày 30!/g, 'đi tới Ngày 59!');
  }
  if (currentDay === 19) {
    out = out.replace(/Day 10 is your second milestone exam\./g, 'Day 19 is your second milestone exam.');
  }
  if (currentDay === 20) {
    out = out.replace(/Day 10 is your second ___ exam\./g, 'Day 19 is your second ___ exam.');
  }

  if (out !== beforeGrad && remapLog) {
    remapLog.push({ day: currentDay, field: fieldLabel, kind: 'graduation_or_milestone_phrase' });
  }

  // 2. Range citations: "Days 31–34", "Ngày 31–34", "NGÀY 46–49" (strictly >= 31..90)
  out = out.replace(/\b(NGÀY|Ngày|Days|Day)\s+(\d{2})(\s*[–-]\s*)(\d{2,3})\b/g, (m, pfx, k1, sep, k2) => {
    const rep = remapRangeToken(pfx, k1, sep, k2, currentDay);
    if (rep !== m && remapLog) {
      remapLog.push({ day: currentDay, field: fieldLabel, from: m, to: rep });
    }
    return rep;
  });

  // 3. Single base-day citations on Days >= 61 (e.g. "Ôn tập Day 31", "(Day 71)"), protecting calendar dates & in-sentence "Day 30" conditional
  if (currentDay >= 61) {
    out = out.replace(/\b(NGÀY|Ngày|Day)\s+(\d{2})\b(?!\s*(?:tháng|[–-]\s*\d))/g, (m, pfx, numStr, offset, fullStr) => {
      const k = Number(numStr);
      // Never remap "given up on Day 30" conditional sentence on Day 179
      const around = fullStr.slice(Math.max(0, offset - 18), Math.min(fullStr.length, offset + m.length + 18));
      if (/given up on Day 30/i.test(around)) return m;
      if (/ngày\s+\d+\s+tháng/i.test(around)) return m;
      // On Even days >= 62, never remap already-correct 180-day references (k === reviewOfDay or Odd spaced-review prefix)
      if (currentDay % 2 === 0) {
        if (k === currentDay || k === currentDay - 1) return m;
        if (/Ôn tập giãn cách \(Ngày \d+\)/.test(around)) return m;
        if (/Ôn nhanh Ngày \d+/.test(around)) return m;
        if (/word from Day \d+|Day \d+ structure|cấu trúc Ngày \d+|trọng tâm Ngày \d+|ngữ cảnh Ngày \d+|vựng lõi Ngày \d+|ngữ pháp Ngày \d+/i.test(around)) {
          return m;
        }
      }
      const mapped = VERIFIED_BASE_DAY_MAP[k];
      if (!mapped || mapped >= currentDay) return m;
      const viPrefix = /^NGÀY$/.test(pfx) ? 'NGÀY' : 'Ngày';
      const rep = `${viPrefix} ${pad2(mapped)}`;
      if (rep !== m && remapLog) {
        remapLog.push({ day: currentDay, field: fieldLabel, from: m, to: rep });
      }
      return rep;
    });
  }

  return out;
}

/* ==========================================================================
 * 9. 200 Non-Colliding Even-Fill Cue Rewrites + Clean Hints (0 ___ & 0 Leaks)
 * ========================================================================== */

const EVEN_FILL_CUE_BY_ANSWER = {
  // Articles
  'the': 'mạo từ xác định',
  'The': 'mạo từ xác định',
  'an': 'mạo từ bất định trước nguyên âm',
  'a': 'mạo từ bất định',
  'the underprivileged': 'the + tính từ chỉ nhóm người yếu thế',
  // Time markers & Present Perfect adverbs
  'since': 'giới từ chỉ mốc thời gian bắt đầu',
  'ever': 'trạng từ hỏi trải nghiệm "đã từng"',
  'yet': 'trạng từ cuối câu phủ định "vẫn chưa"',
  // Future & Modals
  'is going to': 'tương lai gần dựa trên bằng chứng rõ',
  "won't": 'trợ động từ tương lai phủ định viết tắt',
  'have to': 'động từ khuyết thiếu chỉ quy định bắt buộc (2 từ)',
  "mustn't": 'khuyết thiếu chỉ sự cấm đoán viết tắt',
  "don't have to": 'cụm khuyết thiếu "không cần thiết phải" (viết tắt phủ định)',
  'must': 'động từ khuyết thiếu chỉ bắt buộc hoặc suy luận chắc chắn',
  'can\'t': 'khuyết thiếu suy luận phủ định chắc chắn',
  'might': 'khuyết thiếu chỉ khả năng chưa chắc chắn',
  'would': 'trợ động từ mệnh đề chính điều kiện loại 2',
  'Should': 'trợ động từ đảo ngữ điều kiện loại 1',
  'Had': 'trợ động từ đảo ngữ điều kiện loại 3',
  "can't have been": 'khuyết thiếu suy luận phủ định trong quá khứ + be',
  // Wh- & Question tags
  'Who': 'từ để hỏi chỉ người',
  "don't you": 'câu hỏi đuôi phủ định tương ứng',
  'did she': 'câu hỏi đuôi khẳng định tương ứng',
  // Conjunctions & Discourse markers
  'Although': 'liên từ nhượng bộ + mệnh đề',
  'so': 'liên từ kết hợp chỉ kết quả',
  'or': 'liên từ chỉ sự lựa chọn',
  'Unless': 'liên từ điều kiện phủ định (= If ... not)',
  'than': 'liên từ đi cặp với no sooner',
  'But for': 'cụm giới từ giả định "nếu không nhờ có"',
  'Despite': 'giới từ nhượng bộ + V-ing hoặc cụm danh từ',
  'Much as': 'cụm liên từ nhượng bộ nhấn mạnh cảm xúc (2 từ)',
  'the fact': 'cụm danh từ nối sau in spite of trước that',
  'in order that': 'cụm liên từ chỉ mục đích + mệnh đề (3 từ)',
  'such an': 'cấu trúc nhấn mạnh trước cụm danh từ số ít bắt đầu bằng nguyên âm',
  'for fear that': 'cụm liên từ "vì sợ rằng" + mệnh đề',
  'for fear of': 'cụm giới từ "vì sợ bị" + V-ing',
  'whereas': 'liên từ đối chiếu tương phản đối xứng',
  'Seeing that': 'cụm liên từ chỉ lý do thực tế đầu câu (2 từ)',
  'inasmuch as': 'cụm liên từ học thuật "bởi lẽ rằng" (2 từ)',
  'Now that': 'cụm liên từ chỉ bối cảnh mới đã hoàn tất (2 từ)',
  'nevertheless': 'trạng từ liên kết nhượng bộ sau dấu chấm phẩy ("tuy nhiên")',
  'consequently': 'trạng từ liên kết chỉ hệ quả ("do đó")',
  'conversely': 'trạng từ liên kết đối lập hai xu hướng ("ngược lại")',
  'Notwithstanding': 'giới từ trang trọng chỉ sự bất chấp đầu câu',
  'thereby': 'trạng từ chỉ hệ quả kéo theo trước V-ing ("nhờ đó, qua đó")',
  'Significant though': 'đảo tính từ "Significant" + liên từ nhượng bộ (2 từ)',
  // Relative, Cleft & Substitution pronouns
  'whose': 'đại từ quan hệ chỉ sở hữu',
  'when': 'trạng từ quan hệ chỉ thời gian',
  'which': 'đại từ quan hệ chỉ sự vật hoặc cả mệnh đề',
  'whom': 'đại từ quan hệ tân ngữ chỉ người sau giới từ',
  'What': 'từ mở đầu mệnh đề danh ngữ hoặc câu cảm thán + cụm danh từ',
  'How': 'từ cảm thán đi trực tiếp trước tính từ hoặc trạng từ',
  'that': 'đại từ liên kết nhấn mạnh trong câu chẻ It was ...',
  'ones': 'đại từ thay thế cho danh từ đếm được số nhiều',
  'If so': 'cụm thế mệnh đề điều kiện khẳng định ("Nếu đúng vậy")',
  'that of': 'cụm đại từ thay thế cho danh từ số ít + of',
  // Quantifiers, Comparisons & Prepositions
  'a few': 'lượng từ chỉ "một vài" + danh từ số nhiều',
  'some': 'lượng từ dùng trong câu đề nghị lịch sự',
  'much': 'lượng từ đi với danh từ không đếm được trong câu phủ định',
  'a great deal of': 'cụm lượng từ học thuật "một lượng lớn" + N không đếm được (4 từ)',
  'None of': 'lượng từ phủ định cho nhóm từ 3 đối tượng trở lên + of',
  'three times as costly': 'so sánh bội số "gấp ba lần" với costly đi trước as',
  'considerably': 'trạng từ nhấn mạnh mức độ trước so sánh hơn ("đáng kể")',
  'The more': 'cấu trúc mở đầu so sánh kép "Càng nhiều..."',
  'the smoother': 'vế hai so sánh kép của tính từ smooth',
  'at': 'giới từ đi với night hoặc thời điểm cố định',
  'of': 'giới từ đi sau cấu trúc accuse sb',
  'against': 'giới từ đi sau cấu trúc warn sb',
  'to': 'giới từ đi sau động từ adhere',
  'by': 'giới từ đi sau động từ abide',
  'upon': 'giới từ trang trọng đi sau động từ infringe (4 chữ cái)',
  'to evaluating': 'giới từ đối chiếu sau prefer V-ing + V-ing của evaluate',
  // Auxiliaries, Subjunctive, Hedging & Reporting
  'told': 'động từ tường thuật đi trực tiếp với tân ngữ chỉ người',
  'not be': 'phủ định thức giả định hiện tại của to be',
  'not': 'phó từ phủ định đứng sau chủ ngữ trong đảo ngữ Were',
  'does': 'trợ động từ đảo ngữ hiện tại đơn số ít',
  'did': 'trợ động từ đảo ngữ quá khứ đơn',
  'had': 'trợ động từ quá khứ hoàn thành',
  'has': 'trợ động từ hiện tại hoàn thành số ít',
  'was': 'động từ to be quá khứ số ít',
  'were': 'động từ to be giả định ở điều kiện loại 2',
  'are': 'động từ to be hiện tại số nhiều',
  'will have been': 'trợ động từ bị động tương lai hoàn thành trước V3',
  'to have been': 'nguyên mẫu hoàn thành bị động sau is believed',
  'appear to': 'động từ rào đón "dường như" + to (chia số nhiều)',
  'tend to': 'động từ rào đón "có xu hướng" + to (chia số nhiều)',
  // Phrasal verbs, Collocations, Idioms & Academic Lexicon
  'look after': 'cụm động từ: chăm sóc, trông nom',
  'put off': 'cụm động từ: trì hoãn',
  'step down': 'cụm động từ: từ chức, rút lui khỏi vị trí',
  'bail out': 'cụm động từ: cứu trợ tài chính khẩn cấp',
  'factor in': 'cụm động từ: tính đến, đưa vào tính toán',
  'rule out': 'cụm động từ: loại trừ khả năng',
  'stem from': 'cụm động từ: bắt nguồn từ',
  'carried out': 'cụm động từ ở quá khứ đơn: tiến hành, thực hiện',
  'accounts for': 'cụm động từ ở hiện tại đơn: chiếm tỷ lệ',
  'reached': 'động từ quá khứ kết hợp với a consensus ("đạt được")',
  'poses': 'động từ hiện tại số ít kết hợp với a threat ("gây ra")',
  'exert': 'động từ kết hợp với influence ("tạo ra, gây ảnh hưởng")',
  'the tip of the iceberg': 'thành ngữ: phần nổi của tảng băng chìm (5 từ)',
  'By and large': 'thành ngữ trạng ngữ: nhìn chung, xét trên tổng thể (3 từ)',
  'stumbling block': 'cụm ẩn dụ: rào cản, chướng ngại vật (2 từ)',
  'outweigh': 'động từ ghép tiền tố out-: lớn hơn, vượt trội hơn về lợi ích',
  'misinterpret': 'động từ tiền tố mis-: hiểu sai, diễn giải sai',
  'counteract': 'động từ tiền tố counter-: trung hòa, chống lại tác động',
  'outperformed': 'động từ quá khứ tiền tố out-: đạt hiệu quả vượt trội hơn',
  'counterproductive': 'tính từ tiền tố counter-: phản tác dụng',
  'ascertain': 'động từ trang trọng B2: xác minh cho rõ',
  'expedite': 'động từ trang trọng B2: đẩy nhanh tiến độ',
  'rectify': 'động từ trang trọng B2: khắc phục, sửa chữa sai sót',
  'mitigate': 'động từ học thuật B2: giảm nhẹ tác động tiêu cực',
  'sprawl': 'danh từ đô thị học: sự lan rộng đô thị thiếu kiểm soát',
  'Biophilic': 'tính từ kiến trúc: giao hòa tự nhiên, ưa sinh học',
  'its clinical impartiality': 'cụm danh từ song hành: its + clinical + danh từ của impartial',
  'infer': 'động từ nguyên mẫu số nhiều: suy luận ra quy luật',
  'It remains debatable': 'cụm mở đầu khách quan: It + remains + tính từ "đáng tranh luận"',
  'does language mastery enhance': 'đảo ngữ hiện tại đơn với chủ ngữ "language mastery" và động từ "enhance"',
  'the learners': 'chủ ngữ chỉ người học ("the + danh từ số nhiều") đồng quy chiếu với phân từ đầu câu'
};

const EXTENDED_LEMMA_CUE_BY_QID = {
  q_78abff5e: 'start',
  q_e1a11e0b: 'fast',
  q_38dee56d: 'peaceful',
  q_3af56768: 'smart',
  q_d5144211: 'beautiful',
  q_bb13a5b8: 'hard',
  q_695de727: 'invent',
  q_7c91774a: 'decorate',
  q_28715f9d: 'translate',
  q_ff9b5f8d: 'watch',
  q_feafc33c: 'travel',
  q_e853b402: 'walk',
  q_0a87347b: 'live',
  q_75b44ade: 'verify',
  q_44298091: 'damage',
  q_83112d21: 'conclude',
  q_5fbe673e: 'rain',
  q_b94a7dfa: 'use',
  q_485a8e2d: 'overlook',
  q_b3648a54: 'diversify',
  q_89d9f5b1: 'introduce',
  q_5e14053c: 'force · suy đoán quá khứ khả năng chưa chắc chắn',
  q_59d48612: 'transport · suy luận quá khứ chắc chắn khẳng định',
  q_1b5c6bc3: 'translate · đã làm nhưng hóa ra không cần thiết: needn\'t have + V3',
  q_a31057e1: 'micromanage · lẽ ra không nên làm trong quá khứ: shouldn\'t have + V3',
  q_eb74b213: 'review',
  q_0658a7e7: 'go · suy luận quá khứ chắc chắn khẳng định',
  q_c7dce86b: 'prepare · đã làm nhưng không cần thiết: needn\'t have + V3',
  q_7ebc552f: 'violate · rút gọn mệnh đề quan hệ',
  q_06033eb4: 'take · phân từ rút gọn đồng chủ ngữ',
  q_909a3c55: 'realize · phân từ rút gọn đồng chủ ngữ',
  q_3f8471a2: 'leave · phân từ hoàn thành bị động',
  q_c7b9e36a: 'pass · phân từ hoàn thành chủ động',
  q_ff28a1c8: 'test',
  q_8191bad3: 'hide · nguyên mẫu hoàn thành sau is alleged',
  q_7a143e4e: 'install',
  q_59451413: 'send',
  q_84df01ca: 'not / text',
  q_cc90a6b1: 'impair · nguyên mẫu hoàn thành sau appears',
  q_2a1b5895: 'not / score · danh động từ hoàn thành sau giới từ for',
  q_83d1f359: 'compromise · danh động từ bị động sau from',
  q_e315139e: 'scan · danh động từ bị động sau object to',
  q_17499e49: 'comprehend · chia từ loại phù hợp',
  q_9b180dfb: 'reluctant · chia danh từ hóa phù hợp',
  q_bf7bfcb0: 'proliferate · chia danh từ hóa phù hợp',
  q_914a98b5: 'plausible · chia từ loại phù hợp',
  q_99f9bd6f: 'argue · chia trạng từ rào đón phù hợp',
  q_f38ace9a: 'enforce · cấu trúc song hành sau both to V and...',
  q_308e644d: 'reveal',
  q_7ce30084: 'arbitrate'
};

function findFirstParenAfterBlank(sentence) {
  const blankIdx = sentence.indexOf('___');
  if (blankIdx === -1) return null;
  let start = -1;
  for (let i = blankIdx + 3; i < sentence.length; i++) {
    if (/\s/.test(sentence[i])) continue;
    if (sentence[i] === '(') start = i;
    break;
  }
  if (start === -1) return null;
  let depth = 0;
  for (let i = start; i < sentence.length; i++) {
    if (sentence[i] === '(') depth++;
    else if (sentence[i] === ')') {
      depth--;
      if (depth === 0) {
        return {
          start,
          end: i + 1,
          inner: sentence.slice(start + 1, i)
        };
      }
    }
  }
  return null;
}

function rewriteLeakedEvenFillPrompt(q, oddPromptsSet, usedEvenPromptsSet) {
  if (!q || typeof q.sentence !== 'string') return false;
  const pInfo = findFirstParenAfterBlank(q.sentence);
  if (!pInfo || !pInfo.inner.includes(' / ')) return false;
  // Keep valid "(not / verb)" prompts untouched unless they have 3 slash options
  const slashParts = pInfo.inner.split('/').map(s => s.trim()).filter(Boolean);
  if (slashParts.length === 2 && /^not$/i.test(slashParts[0])) return false;

  let cue = EXTENDED_LEMMA_CUE_BY_QID[q.qid] || EVEN_FILL_CUE_BY_ANSWER[q.answer] || EVEN_FILL_CUE_BY_ANSWER[String(q.answer).trim()];
  if (!cue) {
    cue = 'điền từ hoặc cụm cấu trúc ngữ pháp phù hợp';
  }

  let nextSent = (
    q.sentence.slice(0, pInfo.start) +
    `(${cue})` +
    q.sentence.slice(pInfo.end)
  )
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();

  const pKey = normPrompt(nextSent);
  if ((oddPromptsSet && oddPromptsSet.has(pKey)) || (usedEvenPromptsSet && usedEvenPromptsSet.has(pKey))) {
    nextSent = (
      q.sentence.slice(0, pInfo.start) +
      `(${cue} · rèn phản xạ)` +
      q.sentence.slice(pInfo.end)
    )
      .replace(/\s+([.,!?;:])/g, '$1')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  q.sentence = nextSent;
  return true;
}

function describeAnswerFormWithoutLeak(ans) {
  const a = String(ans || '').trim().toLowerCase();
  if (a === 'a' || a === 'an') return 'mạo từ bất định phù hợp';
  if (a === 'the') return 'mạo từ xác định';
  if (a === 'who' || a === 'what' || a === 'which' || a === 'whose' || a === 'whom' || a === 'where' || a === 'when') return 'từ nghi vấn / đại từ quan hệ phù hợp';
  if (a.includes("n't ") || a === 'did she' || a === "don't you") return 'trợ động từ và đại từ hỏi đuôi tương ứng';
  if (a.startsWith('more ') || a.endsWith('er')) return 'dạng so sánh hơn chuẩn xác';
  if (a.startsWith('the most ') || a.startsWith('most ') || a.endsWith('est')) return 'dạng so sánh nhất chuẩn xác';
  if (a.startsWith('to ')) return 'động từ nguyên mẫu có to';
  if (a.endsWith('ing') && !a.includes(' ')) return 'danh động từ đuôi -ing';
  return 'dạng từ hoặc cấu trúc đúng theo quy tắc';
}

function cleanCensoredHint(hint, answer, reviewDayNum) {
  if (typeof hint !== 'string' || !hint.includes('___')) return hint;
  const repPhrase = describeAnswerFormWithoutLeak(answer);
  let out = hint
    .replace(/Cụm từ nối In spite of the ___ that \+ S \+ V/gi, 'Cụm liên từ nhượng bộ có danh từ nối đứng giữa "In spite of the ... that" + mệnh đề.')
    .replace(/Cụm liên từ Even ___ \(Mặc dù\)/gi, 'Cụm liên từ nhượng bộ nhấn mạnh đi ngay sau "Even" mang nghĩa "Mặc dù".')
    .replace(/Cấu trúc ___ as \+ S \+ V \(Dù rất\.\.\.\)/gi, 'Cấu trúc nhượng bộ đứng đầu câu trước "as + S + V" mang nghĩa "Dù rất...".')
    .replace(/Động từ chỉ trạng thái ___ không chia tiếp diễn/gi, 'Động từ chỉ trạng thái nhận thức không chia ở thì tiếp diễn')
    .replace(/→\s*(?:chọn|dùng|chia|mượn|đảo)?\s*___(?:\s*lên trước chủ ngữ)?/gi, `→ điền ${repPhrase}`)
    .replace(/(?:bắt buộc dùng mạo từ xác định|dùng mạo từ|dùng từ để hỏi|dùng liên từ|dùng cụm giới từ|dùng giới từ|cần giới từ|cần danh từ học thuật|đi với động từ|chia động từ số ít|động từ chia số ít|động từ chia số nhiều|chia so sánh hơn là|dùng Perfect Infinitive|dùng Passive Gerund|là Passive Gerund|ưu tiên dùng|dùng|chọn|chia)\s+___/gi, m => {
      const prefix = m.replace(/\s*___$/, '').trim();
      if (/^(dùng|chọn|chia)$/i.test(prefix)) return `điền ${repPhrase}`;
      return `${prefix} phù hợp`;
    })
    .replace(/^___\s*=\s*/i, 'Cụm từ cần điền mang nghĩa: ')
    .replace(/^___\s+nghĩa là/i, 'Cụm động từ cần điền có nghĩa là')
    .replace(/^___\s+thay thế cho/i, 'Cụm đại từ thế cần điền dùng để thay thế cho')
    .replace(/^Đại từ\s+___\s+thay thế/i, 'Đại từ thế số nhiều dùng để thay thế')
    .replace(/^Trạng từ\s+___\s+bổ nghĩa/i, 'Trạng từ rào đón học thuật bổ nghĩa')
    .replace(/^___\s*\(/i, 'Liên từ cần điền (')
    .replace(/^___\s*\+/i, 'Cụm liên từ cần điền +')
    .replace(/___/g, repPhrase)
    .replace(/\s{2,}/g, ' ')
    .replace(/\.\./g, '.')
    .trim();

  if (!/[.!?]$/.test(out)) out += '.';
  if (hintLeaksAnswer(out, answer)) {
    out = `Áp dụng đúng quy tắc ngữ pháp trọng tâm của Ngày ${pad2(reviewDayNum || 1)} theo dấu hiệu trong câu.`;
  }
  return sanitizeDisplayDash(out);
}

function enrichGenericOddHint(q, dayObj) {
  const h = String(q.hint || '');
  if (!/^Chia hoặc chọn dạng đúng|^Điền từ\/cụm từ phù hợp/i.test(h)) return h;

  const sent = String(q.sentence || '');
  const ans = String(q.answer || '').trim();
  const ansLow = ans.toLowerCase();
  const twoBlankNote = h.includes('Có 2 chỗ trống')
    ? ' Có 2 chỗ trống: gõ cả hai từ cách nhau bằng dấu cách (hoặc cả cụm từ chỗ trống thứ nhất đến chỗ trống thứ hai).'
    : '';

  let cue = '';
  if (/\b(enjoy|detest|don't mind|fancy|adore|prefer|loves)\b/i.test(sent) && ansLow.endsWith('ing')) {
    cue = ansLow.startsWith('to ')
      ? 'Cụm tính từ "be addicted to" có "to" là giới từ → theo sau dùng to + V-ing.'
      : 'Sau nhóm động từ chỉ sở thích (enjoy, adore, fancy, detest, don\'t mind, love) dùng danh động từ V-ing.';
  } else if (/\bis addicted\b/i.test(sent)) {
    cue = 'Cấu trúc cố định "be addicted to + V-ing" (nghiện làm việc gì).';
  } else if (/\b(would like|would love|would prefer)\b/i.test(sent)) {
    cue = 'Sau các cụm lịch sự có "would" (would like / love / prefer) bắt buộc dùng động từ nguyên mẫu có to.';
  } else if (/\bthan\b/i.test(sent) || /speak a bit ___/i.test(sent)) {
    cue = /^(worse|better|farther|further)$/.test(ansLow)
      ? 'So sánh hơn dạng bất quy tắc của tính từ/trạng từ trong ngoặc.'
      : ansLow.startsWith('more ')
        ? 'So sánh hơn với tính từ hoặc trạng từ dài (>= 2 âm tiết): thêm từ chỉ mức độ hơn phía trước.'
        : 'So sánh hơn với tính từ hoặc trạng từ ngắn (1 âm tiết / đuôi -y): biến đổi hậu tố so sánh hơn.';
  } else if (/\bthe ___ \(/i.test(sent)) {
    cue = /^(worst|best|farthest|furthest)$/.test(ansLow)
      ? 'So sánh nhất dạng bất quy tắc đứng sau mạo từ "the".'
      : ansLow.startsWith('most ')
        ? 'So sánh nhất với tính từ dài sau "the": dùng từ chỉ cực cấp trước tính từ.'
        : 'So sánh nhất với tính từ ngắn sau "the": thêm hậu tố so sánh nhất vào tính từ.';
  } else if (/\((?:a\/an\/the|a\/the|the\/a|x\/a|a\/an|x\/the|the\/x|a\/an\/the\/x)\)/i.test(sent)) {
    if (ansLow === 'x') {
      cue = 'Danh từ không đếm được chỉ chung, môn thể thao, phương tiện sau "by" hoặc tên hồ/thành phố đơn lẻ → dùng mạo từ rỗng (gõ x).';
    } else if (ansLow === 'the') {
      cue = 'Danh từ đã xác định cụ thể, vật thể duy nhất, nhạc cụ hoặc so sánh nhất → dùng mạo từ xác định.';
    } else {
      cue = 'Danh từ đếm được số ít nhắc lần đầu: xét âm bắt đầu (nguyên âm / h câm hay phụ âm) để chọn mạo từ bất định.';
    }
  } else if (/,\s*___\s*(?:he|she|we|you|they|it)\?$/i.test(sent)) {
    if (/^Let's\b/i.test(sent)) {
      cue = 'Câu rủ rê mở đầu bằng "Let\'s" luôn dùng trợ động từ hỏi đuôi đặc biệt tương ứng với "we".';
    } else if (/^Close\b|^Open\b|^Don't\b/i.test(sent)) {
      cue = 'Câu mệnh lệnh ở vế đầu dùng trợ động từ tương lai lịch sự trong phần câu hỏi đuôi.';
    } else {
      cue = 'Câu hỏi đuôi: xác định thì và trạng thái khẳng định/phủ định của vế trước để mượn trợ động từ trái dấu.';
    }
  } else if (/^\s*___\s*\((?:What\/Who|How long\/How often)\)/i.test(sent)) {
    cue = /Tom\.$/.test(sent)
      ? 'Câu trả lời chỉ người ("Tom") nên chọn từ để hỏi về người.'
      : 'Câu trả lời chỉ khoảng thời gian ("For 5 years" / "3 years") nên chọn từ để hỏi độ dài thời gian.';
  } else if (/\((?:have to|don't have to|doesn't have to|should|mustn't)[^)]*\)/i.test(sent)) {
    if (ansLow === "mustn't") cue = 'Diễn tả điều bị cấm đoán nghiêm ngặt hoặc vi phạm quy tắc/pháp luật.';
    else if (ansLow.includes('have to') && ansLow.includes("n't")) cue = 'Diễn tả việc không cần thiết phải làm (không bắt buộc).';
    else if (ansLow === 'have to') cue = 'Diễn tả nghĩa vụ bắt buộc theo quy định, nội quy hoặc thủ tục khách quan.';
    else cue = 'Diễn tả lời khuyên tốt cho sức khỏe và thói quen hằng ngày.';
  } else if (/\bIf\b|\bUnless\b/i.test(sent)) {
    if (/would\b/i.test(sent) || ansLow.startsWith('would ') || ansLow === 'were' || ansLow === 'studied' || ansLow === 'had' || ansLow === 'knew' || ansLow === 'won' || ansLow === 'went') {
      cue = ansLow.startsWith('would')
        ? 'Mệnh đề chính của Câu điều kiện Loại 2 (giả định trái hiện tại): trợ động từ quá khứ khuyết thiếu + V nguyên mẫu.'
        : 'Mệnh đề If của Câu điều kiện Loại 2 (giả định trái hiện tại): chia ở Quá khứ đơn (to be ưu tiên ngôi giả định).';
    } else {
      cue = ansLow.startsWith('will')
        ? 'Mệnh đề kết quả của Câu điều kiện Loại 1 (có thật): chia ở Tương lai đơn.'
        : 'Mệnh đề điều kiện (If / Unless) Loại 1: chia động từ ở Hiện tại đơn theo chủ ngữ.';
    }
  } else if (dayObj.day === 21 || dayObj.day === 29 || /\b(?:tired|cold|crying|burger|reading books|pen|hard|hungry)\b/i.test(sent)) {
    if (ansLow === 'although') cue = 'Hai mệnh đề mang nghĩa đối lập nhượng bộ ("Mặc dù ... nhưng vẫn ..."): điền liên từ phụ thuộc chỉ sự nhượng bộ.';
    else if (ansLow === 'because') cue = 'Mệnh đề phía sau giải thích nguyên nhân trực tiếp: điền liên từ chỉ lý do.';
    else if (ansLow === 'so') cue = 'Mệnh đề sau dấu phẩy chỉ kết quả kéo theo: điền liên từ kết hợp chỉ hệ quả.';
    else if (ansLow === 'but') cue = 'Nối hai ý tương phản trực tiếp sau dấu phẩy: điền liên từ kết hợp chỉ sự đối lập.';
    else if (ansLow === 'or') cue = 'Đưa ra hai phương án lựa chọn: điền liên từ kết hợp chỉ sự lựa chọn.';
    else if (ansLow === 'and') cue = 'Bổ sung thêm danh từ cùng chức năng: điền liên từ kết hợp liệt kê.';
  }

  if (!cue) {
    if (/\bsince\b|\bfor \d+ years\b/i.test(sent)) cue = 'Dấu hiệu kéo dài đến hiện tại (since / for): chia ở Thì Hiện tại hoàn thành.';
    else if (/\byet\b/i.test(sent)) cue = 'Cuối câu phủ định Hiện tại hoàn thành: điền trạng từ chỉ việc "vẫn chưa" hoàn tất.';
    else if (/\bwhen the (?:phone rang|lights went out)\b|\bat 5 PM yesterday\b/i.test(sent)) cue = 'Hành động đang diễn ra tại mốc quá khứ hoặc trước khi sự việc khác cắt ngang: chia Quá khứ tiếp diễn.';
    else if (/\bdark clouds\b/i.test(sent)) cue = 'Dự đoán tương lai dựa trên bằng chứng trực quan ngay trước mắt: dùng cấu trúc tương lai gần.';
    else if (/\blast week\b|\byesterday\b|\bAlthough it was raining\b/i.test(sent)) cue = 'Sự việc đã xảy ra và kết thúc trong quá khứ: chia động từ ở Quá khứ đơn.';
    else if (/\bdon't have to ___\b/i.test(sent)) cue = 'Sau cụm động từ khuyết thiếu "don\'t have to" dùng động từ nguyên mẫu không to.';
    else cue = `Áp dụng quy tắc trọng tâm của bài (${sanitizeDisplayDash(dayObj.grammar.point)}) phù hợp với chủ ngữ và dấu hiệu thời gian.`;
  }

  const combined = (cue + twoBlankNote).trim();
  return hintLeaksAnswer(combined, ans)
    ? `Xác định dấu hiệu ngữ pháp và chủ ngữ trong câu để chia đúng cấu trúc trọng tâm.${twoBlankNote}`
    : combined;
}

/* ==========================================================================
 * 10. Set A/B Vocab Tiering + Deterministic practiceCoreQids / examCoreQids
 * ========================================================================== */

const COLLISION_OUTLIER_WORDS = new Set([
  'watershed moment', 'cornerstone achievement', 'landmark accomplishment',
  'annals of history', 'strategic undertaking', 'forensic inquiry',
  'substantiate claims', 'remediate defects', 'quandary', 'grit and tenacity',
  'fiduciary exposure', 'metropolitan sprawl', 'public answerability',
  'gold standard', 'executive compensation', 'self-governance',
  'geometric harmony', 'alleviate risks', 'regulatory purview',
  'legislative enactment', 'infectious agent', 'environmental custodianship',
  'media hype', 'op-ed column', 'readership reach', 'cross-check',
  'conceptual framework', 'population profile'
]);

const EXTENDED_VOCAB_PREFERENCES = new Set([
  ...COLLISION_OUTLIER_WORDS,
  'stative verb', 'habitual action', 'herding buffaloes', 'loading rice', 'paddy field', 'picturesque', 'craft kit', 'vast',
  'interrupted action', 'simultaneous action', 'stilt house', 'ethnic minority',
  'spontaneous decision',
  'past participle', 'telepathy', 'hologram',
  'sentence transformation', 'time expression',
  'do diy', 'knit',
  'comparison', 'superlative', 'comparative', 'article', 'question tag',
  'independent clause', 'dependent clause', 'conjunction',
  'obligation', 'prohibition', 'necessity', 'permission',
  'condition', 'consequence',
  'hypothetical', 'unreal',
  'complex sentence', 'compound sentence', 'modal verb', 'bare infinitive', 'conditional clause', 'main clause',
  'statement', 'backshift', 'quotation marks',
  'word order', 'auxiliary verb',
  'passive voice', 'active voice', 'reported speech', 'direct speech', 'agent',
  'probability', 'deduction',
  'phrasal verb', 'particle',
  'gerund', 'infinitive',
  'quantifier', 'countable', 'uncountable',
  'preposition', 'exclamation',
  'causative',
  'dangling modifier', 'subjunctive', 'cleft sentence', 'collocation'
]);

const PART_SPECS = [
  ['multipleChoice', 'mc'],
  ['fillBlank', 'fill'],
  ['sentenceBuild', 'build'],
  ['transformation', 'trans'],
  ['review', 'review']
];

const ODD_LESSON_CORE_QUOTAS = { mc: 4, fill: 3, build: 3, trans: 2, review: 2 }; // 14 items
const S1_S4_EXAM_CORE_QUOTAS = { mc: 10, fill: 8, build: 6, trans: 4, review: 4 }; // 32 items

function textMatchesVocab(rawText, vocabObj) {
  const txt = stripHtml(rawText).toLowerCase();
  const en = String(vocabObj && vocabObj.en ? vocabObj.en : '').trim().toLowerCase();
  if (!en || !txt) return false;

  if (en.includes('/')) {
    return en.split('/').map(s => s.trim()).some(part => textMatchesVocab(txt, { en: part }));
  }
  if (en.length <= 3) {
    const re = new RegExp(`(^|[^a-z])${escapeRegExp(en)}(?=$|[^a-z])`, 'i');
    return re.test(txt);
  }
  if (txt.includes(en)) return true;

  const words = en.split(/\s+/).filter(Boolean);
  if (words.length === 1) {
    const w = words[0];
    let stem = w;
    if (w.endsWith('y') && w.length >= 4) stem = w.slice(0, -1);
    else if (w.endsWith('e') && w.length >= 5) stem = w.slice(0, -1);
    else if (w.length >= 6) stem = w.replace(/(ing|ed|tion|ment|ness|ity|ous|ive)$/i, '');

    if (stem.length >= 4) {
      const re = new RegExp(`(^|[^a-z])${escapeRegExp(stem)}[a-z]{0,5}(?=$|[^a-z])`, 'i');
      if (re.test(txt)) return true;
    }
    const irr = {
      take: ['took', 'taken', 'taking', 'takes'],
      give: ['gave', 'given', 'giving', 'gives'],
      run: ['ran', 'running', 'runs'],
      put: ['putting', 'puts'],
      set: ['setting', 'sets'],
      find: ['found', 'finding', 'finds'],
      get: ['got', 'getting', 'gets'],
      be: ['am', 'is', 'are', 'was', 'were', 'been'],
      do: ['did', 'done', 'doing', 'does'],
      have: ['has', 'had', 'having'],
      break: ['broke', 'broken', 'breaking'],
      bring: ['brought', 'bringing'],
      grow: ['grew', 'grown', 'growing'],
      keep: ['kept', 'keeping']
    };
    if (irr[w] && irr[w].some(f => new RegExp(`(^|[^a-z])${f}(?=$|[^a-z])`, 'i').test(txt))) return true;
  } else {
    const head = words[0];
    const tail = words.slice(1).join(' ');
    let tailMatched = txt.includes(tail);
    if (!tailMatched && tail.endsWith('y') && tail.length >= 4) {
      tailMatched = txt.includes(tail.slice(0, -1) + 'ies');
    } else if (!tailMatched && tail.length >= 4) {
      tailMatched = txt.includes(tail + 's');
    }
    if (tailMatched && textMatchesVocab(txt, { en: head })) return true;
  }
  return false;
}

function getQuestionSearchText(part, q) {
  if (part === 'mc') return `${q.q || ''} ${(q.options || []).join(' ')}`;
  if (part === 'build') return `${q.answer || ''}`;
  if (part === 'trans') return `${q.sentence || ''} ${q.answer || ''}`;
  return `${q.sentence || ''} ${q.answer || ''} ${(q.alternatives || []).join(' ')}`;
}

function assignDayVocabTiers(dayObj) {
  if (dayObj.isPractice || !Array.isArray(dayObj.vocab) || !dayObj.vocab.length) return;
  const coreQuota = dayObj.vocab.length <= 12 ? 7 : 8; // 7 on 12-word S5-S6 days; 8 on 13-16-word S1-S4 days

  const exTexts = [];
  for (const [field, part] of PART_SPECS) {
    (dayObj.exercises[field] || []).forEach(q => exTexts.push(getQuestionSearchText(part, q)));
  }
  const dlgText = (dayObj.dialogue && Array.isArray(dayObj.dialogue.lines))
    ? dayObj.dialogue.lines.map(l => l.en).join(' ')
    : '';

  const ranked = dayObj.vocab.map((v, idx) => {
    const key = String(v.en || '').trim().toLowerCase();
    const isOutlier = COLLISION_OUTLIER_WORDS.has(key);
    const isExtPref = EXTENDED_VOCAB_PREFERENCES.has(key);
    let exHits = 0;
    for (const qt of exTexts) {
      if (textMatchesVocab(qt, v)) exHits++;
    }
    const dlgHit = dlgText && textMatchesVocab(dlgText, v) ? 1 : 0;
    // Outliers are strictly forced into 'extended' (-10000); preferred meta/rural items (-1000)
    const score =
      (isOutlier ? -10000 : isExtPref ? -1000 : 0) +
      (exHits > 0 ? 100 : 0) +
      Math.min(exHits, 5) * 10 +
      dlgHit * 15 -
      idx * 0.01;
    return { idx, score };
  });

  ranked.sort((a, b) => b.score - a.score);
  const coreIndices = new Set();
  for (const item of ranked) {
    if (coreIndices.size >= coreQuota) break;
    const vKey = String(dayObj.vocab[item.idx].en || '').trim().toLowerCase();
    if (COLLISION_OUTLIER_WORDS.has(vKey)) continue; // Never place the 28 C1/C2 outliers in Set A core
    coreIndices.add(item.idx);
  }
  // Safety fill if a day hypothetically had > (N - coreQuota) outliers
  for (const item of ranked) {
    if (coreIndices.size >= coreQuota) break;
    coreIndices.add(item.idx);
  }

  dayObj.vocab.forEach((v, idx) => {
    v.tier = coreIndices.has(idx) ? 'core' : 'extended';
  });
}

function computeOddLessonCoreQids(dayObj) {
  const coreVocab = (dayObj.vocab || []).filter(v => v.tier !== 'extended');
  const extVocab = (dayObj.vocab || []).filter(v => v.tier === 'extended');
  const coveredCore = new Set();
  const coveredExt = new Set();
  const selectedQids = [];

  for (const [field, part] of PART_SPECS) {
    const list = dayObj.exercises[field] || [];
    const quota = Math.min(ODD_LESSON_CORE_QUOTAS[part], list.length);
    const pickedIndices = [];
    const usedPolarities = new Set();

    while (pickedIndices.length < quota) {
      let bestIdx = -1;
      let bestScore = -Infinity;
      for (let i = 0; i < list.length; i++) {
        if (pickedIndices.includes(i)) continue;
        const q = list[i];
        const qt = getQuestionSearchText(part, q);
        let s = 0;
        for (const cv of coreVocab) {
          if (textMatchesVocab(qt, cv)) {
            s += coveredCore.has(cv.vid) ? 0.4 : 4.0;
          }
        }
        for (const ev of extVocab) {
          if (textMatchesVocab(qt, ev)) {
            s += coveredExt.has(ev.vid) ? 0.2 : 2.0;
          }
        }
        const rawP = q.q || q.sentence || q.answer || '';
        const pol = rawP.includes('?')
          ? 'interrogative'
          : /\b(not|n't|never|hardly|seldom|rarely|neither|none)\b/i.test(`${rawP} ${q.answer}`)
            ? 'negative'
            : 'affirmative';
        if (!usedPolarities.has(pol)) s += 1.5;
        if (part === 'build' && dayObj.stage <= 4 && Array.isArray(q.words) && q.words.length > 13) {
          s -= 1.5;
        }
        s -= i * 0.001; // deterministic tie-break preserving earlier index
        if (s > bestScore) {
          bestScore = s;
          bestIdx = i;
        }
      }
      if (bestIdx === -1) break;
      pickedIndices.push(bestIdx);
      const pickedQ = list[bestIdx];
      const pqt = getQuestionSearchText(part, pickedQ);
      coreVocab.forEach(cv => { if (textMatchesVocab(pqt, cv)) coveredCore.add(cv.vid); });
      extVocab.forEach(ev => { if (textMatchesVocab(pqt, ev)) coveredExt.add(ev.vid); });
      const rawP = pickedQ.q || pickedQ.sentence || pickedQ.answer || '';
      const pol = rawP.includes('?')
        ? 'interrogative'
        : /\b(not|n't|never|hardly|seldom|rarely|neither|none)\b/i.test(`${rawP} ${pickedQ.answer}`)
          ? 'negative'
          : 'affirmative';
      usedPolarities.add(pol);
    }

    pickedIndices.sort((a, b) => a - b);
    pickedIndices.forEach(i => selectedQids.push(list[i].qid));
  }

  return {
    qids: selectedQids,
    coreCovered: coveredCore.size,
    coreTotal: coreVocab.length,
    coveragePct: coreVocab.length ? Math.round((coveredCore.size / coreVocab.length) * 1000) / 10 : 100
  };
}

function computeExamStandardQids(dayObj) {
  const totalQ = PART_SPECS.reduce((sum, [f]) => sum + ((dayObj.exercises[f] || []).length), 0);
  const selected = [];
  if (totalQ > 34) {
    // S1-S4 60-Q Exams -> 32 balanced stratified items (10 MC, 8 Fill, 6 Build, 4 Trans, 4 Review)
    for (const [field, part] of PART_SPECS) {
      const list = dayObj.exercises[field] || [];
      const quota = Math.min(S1_S4_EXAM_CORE_QUOTAS[part], list.length);
      const indices = [];
      for (let k = 0; k < quota; k++) {
        // Evenly stride across the full part list so every reviewed lesson in the module is sampled fairly
        const idx = Math.min(list.length - 1, Math.floor((k * list.length) / quota));
        if (!indices.includes(idx)) {
          indices.push(idx);
        } else {
          for (let j = 0; j < list.length; j++) {
            if (!indices.includes(j)) { indices.push(j); break; }
          }
        }
      }
      indices.sort((a, b) => a - b);
      indices.forEach(i => selected.push(list[i].qid));
    }
  } else {
    // S5-S6 34-Q Exams -> all 34 items
    for (const [field] of PART_SPECS) {
      (dayObj.exercises[field] || []).forEach(q => selected.push(q.qid));
    }
  }
  return selected;
}

/* ==========================================================================
 * 11. Master Idempotent Pipeline: applyV9CurriculumPatches(curriculum)
 * ========================================================================== */

function loadQidRevisions() {
  return JSON.parse(fs.readFileSync(QID_REVISIONS_PATH, 'utf8'));
}

function loadFrozenSlotCounts() {
  const freezeMap = JSON.parse(fs.readFileSync(QID_FREEZE_PATH, 'utf8'));
  const byDayPart = {};
  for (const slotKey of Object.keys(freezeMap)) {
    const [dStr, part] = slotKey.split(':');
    const dNum = Number(dStr);
    if (!byDayPart[dNum]) byDayPart[dNum] = { mc: 0, fill: 0, build: 0, trans: 0, review: 0 };
    byDayPart[dNum][part]++;
  }
  return { freezeMap, byDayPart };
}

function applyV9CurriculumPatches(curriculum) {
  if (!curriculum || !Array.isArray(curriculum.days) || curriculum.days.length !== 180) {
    throw new Error('applyV9CurriculumPatches requires a 180-day curriculum object');
  }

  const qidRevisions = loadQidRevisions();
  const { freezeMap, byDayPart } = loadFrozenSlotCounts();
  const remapLog = [];
  const stats = {
    semanticRevisionsApplied: 0,
    staleRefsRemapped: 0,
    s14ExamplesUpgraded: 0,
    s14BuildViAdded: 0,
    evenFillLeaksCleaned: 0,
    censoredHintsCleaned: 0,
    oddGenericHintsEnriched: 0,
    postExamDialoguesCurated: 0,
    oddDialoguesExpanded: 0,
    oddPromptWeavesApplied: 0,
    oddCoreCoveragePcts: []
  };

  // Top-level meta dash cleanup + attach qidRevisions
  if (curriculum.meta) {
    curriculum.meta.title = sanitizeDisplayDash(curriculum.meta.title);
    curriculum.meta.subtitle = sanitizeDisplayDash(curriculum.meta.subtitle);
    curriculum.meta.qidRevisions = qidRevisions;
  }
  curriculum.qidRevisions = qidRevisions;
  if (Array.isArray(curriculum.stages)) {
    curriculum.stages.forEach(st => {
      st.name = sanitizeDisplayDash(st.name);
      st.nameEn = sanitizeDisplayDash(st.nameEn);
      st.description = sanitizeDisplayDash(st.description);
    });
  }

  const daysByNum = {};
  curriculum.days.forEach(d => { daysByNum[d.day] = d; });

  // Day 99 vs Day 119 de-collision (before Even-day title/cheat-sheet sync)
  const d99 = daysByNum[99];
  if (d99) {
    d99.title = 'Milestone Exam 10: Kiểm tra Cột mốc Chặng 5.4 (Ngày 91–98) · Xã hội Tương lai';
    d99.titleEn = 'Milestone Exam 10: Stage 5 Sprint 4 Check (Days 91–98) · Future Society';
    d99.dailyGoal = 'Kiểm tra Cột mốc Chặng 5.4 (B1+ Upper-Intermediate): Hệ thống Hoàn thành Tương lai (Future Perfect & Continuous), Cầu khiến & Bị động Nâng cao, Bị động Khách quan và ôn tập liên thông Ngày 61–98.';
    if (d99.grammar) {
      d99.grammar.point = 'KIỂM TRA CỘT MỐC CHẶNG 5.4 (NGÀY 91–97 & ÔN LIÊN THÔNG NGÀY 61–98)';
    }
    const d100 = daysByNum[100];
    if (d100) {
      d100.title = `Tổng ôn mở rộng & Chữa đề: ${d99.title}`;
      d100.titleEn = `Comprehensive Drill: ${d99.titleEn}`;
    }
  }

  // Pass 1: Process all 90 Odd Days first (semantic patches, 2k-1 remaps, examples, build.vi, grammar compression, dialogues, prompt weaves, hints)
  for (const d of curriculum.days) {
    if (d.isPractice) continue;

    // 1a. Verify frozen slot counts & QIDs on Odd Day
    for (const [field, part] of PART_SPECS) {
      const list = d.exercises[field] || [];
      if (list.length !== byDayPart[d.day][part]) {
        throw new Error(`Frozen slot count mismatch on Day ${d.day} ${part}: got ${list.length}, expected ${byDayPart[d.day][part]}`);
      }
      list.forEach((q, idx) => {
        const expectedQid = freezeMap[`${d.day}:${part}:${idx}`];
        if (q.qid !== expectedQid) {
          throw new Error(`Frozen QID mismatch on ${d.day}:${part}:${idx}: got ${q.qid}, expected ${expectedQid}`);
        }
      });
    }

    // 1b. Apply registered semantic QID patches (Days 1, 11, 17)
    d.qidRev = {};
    for (const [field] of PART_SPECS) {
      (d.exercises[field] || []).forEach(q => {
        const patch = SEMANTIC_QID_PATCHES[q.qid];
        if (patch && patch.day === d.day) {
          if (patch.sentence) q.sentence = patch.sentence;
          if (patch.q) q.q = patch.q;
          q.answer = patch.answer;
          q.hint = patch.hint;
          if (Array.isArray(patch.alternatives) && patch.alternatives.length) {
            q.alternatives = patch.alternatives.slice();
          } else {
            delete q.alternatives;
          }
          q.qidRev = qidRevisions[q.qid].rev;
          d.qidRev[q.qid] = qidRevisions[q.qid].rev;
          stats.semanticRevisionsApplied++;
        }
      });
    }

    // 1c. Remap stale 90-day references on Odd Day metadata, grammar & hints/explanations
    d.title = sanitizeDisplayDash(remapOddStaleText(d.title, d.day, remapLog, 'title'));
    d.titleEn = sanitizeDisplayDash(remapOddStaleText(d.titleEn, d.day, remapLog, 'titleEn'));
    d.dailyGoal = sanitizeDisplayDash(remapOddStaleText(d.dailyGoal, d.day, remapLog, 'dailyGoal'));

    if (Array.isArray(d.vocab)) {
      d.vocab.forEach(v => {
        // NEVER touch v.en or v.vid! Only clean vi & example display text
        v.vi = sanitizeDisplayDash(v.vi);
        v.example = sanitizeDisplayDash(remapOddStaleText(v.example, d.day, remapLog, 'vocab.example'));
      });
    }

    if (d.grammar) {
      d.grammar.point = sanitizeDisplayDash(remapOddStaleText(d.grammar.point, d.day, remapLog, 'grammar.point'));
      d.grammar.memoryTip = sanitizeDisplayDash(remapOddStaleText(d.grammar.memoryTip, d.day, remapLog, 'grammar.memoryTip'));
      if (d.grammar.commonMistake) {
        d.grammar.commonMistake.wrong = sanitizeDisplayDash(d.grammar.commonMistake.wrong);
        d.grammar.commonMistake.right = sanitizeDisplayDash(d.grammar.commonMistake.right);
        d.grammar.commonMistake.note = sanitizeDisplayDash(remapOddStaleText(d.grammar.commonMistake.note, d.day, remapLog, 'grammar.commonMistake.note'));
      }

      // 1d. Upgrade S1-S4 grammar.examples to pure-English {en, vi} + clean trailing VI notes on S5-S6
      if (S1_S4_BILINGUAL_EXAMPLES[d.day]) {
        d.grammar.examples = S1_S4_BILINGUAL_EXAMPLES[d.day].map(ex => ({
          en: sanitizeHtmlDisplayDash(ex.en),
          vi: sanitizeDisplayDash(ex.vi)
        }));
        stats.s14ExamplesUpgraded += d.grammar.examples.length;
      } else if (Array.isArray(d.grammar.examples)) {
        d.grammar.examples = d.grammar.examples.map(ex => {
          let en = typeof ex === 'string' ? ex : ex.en;
          let vi = typeof ex === 'string' ? '' : (ex.vi || '');
          en = remapOddStaleText(en, d.day, remapLog, 'grammar.examples.en');
          vi = remapOddStaleText(vi, d.day, remapLog, 'grammar.examples.vi');
          // Strip any trailing <i>(...Vietnamese...)</i> out of en into vi so TTS is 100% pure English!
          en = en.replace(/\s*<i>\(([^<]*[À-ỹ][^<]*)\)<\/i>/g, (_, note) => {
            if (vi && !vi.includes(note)) vi = `${vi.replace(/\.$/, '')} (${note}).`;
            return '';
          });
          // Replace <u> tags if any remain clean, and remove em-dashes
          return {
            en: sanitizeHtmlDisplayDash(en),
            vi: sanitizeDisplayDash(vi)
          };
        });
      }

      // 1e. Compress Odd grammar prose walls to <= 140w structured formulas/tables
      if (S1_S4_ODD_GRAMMAR_TABLES[d.day]) {
        d.grammar.explanation = S1_S4_ODD_GRAMMAR_TABLES[d.day];
      } else {
        const remappedExpl = remapOddStaleText(d.grammar.explanation, d.day, remapLog, 'grammar.explanation');
        d.grammar.explanation = compressS5S6OddGrammarHtml(d.day, remappedExpl);
      }
    }

    // 1f. Expand short A1-A2 Odd dialogues & enrich zero-vocab dialogues
    if (!d.isExam && EXPANDED_ODD_DIALOGUES[d.day]) {
      d.dialogue = {
        titleVi: sanitizeDisplayDash(EXPANDED_ODD_DIALOGUES[d.day].titleVi),
        lines: EXPANDED_ODD_DIALOGUES[d.day].lines.map(l => ({
          speaker: sanitizeDisplayDash(l.speaker),
          en: sanitizeDisplayDash(l.en),
          vi: sanitizeDisplayDash(l.vi)
        }))
      };
      stats.oddDialoguesExpanded++;
    } else if (d.dialogue && Array.isArray(d.dialogue.lines)) {
      d.dialogue.titleVi = sanitizeDisplayDash(d.dialogue.titleVi);
      d.dialogue.lines.forEach(l => {
        l.speaker = sanitizeDisplayDash(l.speaker);
        l.en = sanitizeDisplayDash(l.en);
        l.vi = sanitizeDisplayDash(l.vi);
      });
    }

    // 1g. Populate S1-S4 sentenceBuild q.vi, apply surgical prompt context weaves, remap hints/explanations, enrich generic Odd hints
    const pairedEven = daysByNum[d.day + 1];
    const evenPromptNorms = new Set();
    if (pairedEven && pairedEven.exercises) {
      for (const [ef, ep] of PART_SPECS) {
        (pairedEven.exercises[ef] || []).forEach(eq => {
          const raw = ep === 'mc' ? eq.q : ep === 'build' ? eq.answer : eq.sentence;
          if (raw) evenPromptNorms.add(normPrompt(raw));
        });
      }
    }

    const intraOddNorms = new Set();
    for (const [field, part] of PART_SPECS) {
      (d.exercises[field] || []).forEach(q => {
        const weave = ODD_PROMPT_CONTEXT_WEAVES[q.qid];
        if (weave) {
          const candidate = weave.q || weave.sentence;
          const cNorm = normPrompt(candidate);
          if (!evenPromptNorms.has(cNorm) && !intraOddNorms.has(cNorm)) {
            if (weave.q) q.q = weave.q;
            if (weave.sentence) q.sentence = weave.sentence;
            stats.oddPromptWeavesApplied++;
          }
        }

        if (part === 'mc') {
          q.q = sanitizeDisplayDash(remapOddStaleText(q.q, d.day, remapLog, 'ex.mc.q'));
          q.explanation = sanitizeDisplayDash(remapOddStaleText(q.explanation, d.day, remapLog, 'ex.mc.explanation'));
          intraOddNorms.add(normPrompt(q.q));
        } else if (part === 'build') {
          if (S1_S4_BUILD_VI_BY_QID[q.qid]) {
            q.vi = S1_S4_BUILD_VI_BY_QID[q.qid];
            stats.s14BuildViAdded++;
          } else if (q.vi) {
            q.vi = sanitizeDisplayDash(remapOddStaleText(q.vi, d.day, remapLog, 'ex.build.vi'));
          }
          q.explanation = sanitizeDisplayDash(remapOddStaleText(q.explanation, d.day, remapLog, 'ex.build.explanation'));
          intraOddNorms.add(normPrompt(q.answer));
        } else if (part === 'trans') {
          q.sentence = sanitizeDisplayDash(q.sentence);
          let th = remapOddStaleText(q.hint, d.day, remapLog, 'ex.trans.hint');
          if (th && th.includes('___')) {
            th = cleanCensoredHint(th, q.answer, d.day);
            stats.censoredHintsCleaned++;
          }
          q.hint = sanitizeDisplayDash(th);
          intraOddNorms.add(normPrompt(q.sentence));
        } else {
          // fill & review
          q.sentence = sanitizeDisplayDash(remapOddStaleText(q.sentence, d.day, remapLog, `ex.${part}.sentence`));
          const beforeHint = q.hint;
          let nextHint = remapOddStaleText(q.hint, d.day, remapLog, `ex.${part}.hint`);
          if (nextHint && nextHint.includes('___')) {
            nextHint = cleanCensoredHint(nextHint, q.answer, d.day);
            stats.censoredHintsCleaned++;
          }
          nextHint = enrichGenericOddHint({ ...q, hint: nextHint }, d);
          if (nextHint !== beforeHint && /^Chia hoặc chọn dạng đúng|^Điền từ\/cụm từ phù hợp/i.test(beforeHint || '')) {
            stats.oddGenericHintsEnriched++;
          }
          q.hint = sanitizeDisplayDash(nextHint);
          intraOddNorms.add(normPrompt(q.sentence));
        }
      });
    }

    // 1h. Assign Set A ('core') / Set B ('extended') vocab tiers & compute practiceCoreQids / examCoreQids
    assignDayVocabTiers(d);
    if (d.isExam) {
      const examQids = computeExamStandardQids(d);
      d.examCoreQids = examQids;
      d.practiceCoreQids = examQids;
      d.estimatedMinutes = 25;
    } else {
      const coreSel = computeOddLessonCoreQids(d);
      d.practiceCoreQids = coreSel.qids;
      stats.oddCoreCoveragePcts.push({ day: d.day, ...coreSel });
      d.estimatedMinutes = d.stage <= 2 ? 18 : 20;
    }

    d.titleShort = computeTitleShort(d);
  }

  // Pass 2: Process all 90 Even Practice & Debrief Days (cheat-sheets, 18 post-exam dialogues, 200 Even-Fill rewrites, 93 censored hints)
  for (const d of curriculum.days) {
    if (!d.isPractice) continue;
    const pairedOdd = daysByNum[d.reviewOfDay];
    if (!pairedOdd) throw new Error(`Even Day ${d.day} missing paired Odd Day ${d.reviewOfDay}`);

    // 2a. Verify frozen slot counts & QIDs on Even Day
    for (const [field, part] of PART_SPECS) {
      const list = d.exercises[field] || [];
      if (list.length !== byDayPart[d.day][part]) {
        throw new Error(`Frozen slot count mismatch on Even Day ${d.day} ${part}: got ${list.length}, expected ${byDayPart[d.day][part]}`);
      }
      list.forEach((q, idx) => {
        const expectedQid = freezeMap[`${d.day}:${part}:${idx}`];
        if (q.qid !== expectedQid) {
          throw new Error(`Frozen QID mismatch on ${d.day}:${part}:${idx}: got ${q.qid}, expected ${expectedQid}`);
        }
      });
    }

    // 2b. Apply any registered semantic QID patches on Even Day (specifically D126 fillBlank[0] q_08791fea)
    d.qidRev = {};
    for (const [field] of PART_SPECS) {
      (d.exercises[field] || []).forEach(q => {
        const patch = SEMANTIC_QID_PATCHES[q.qid];
        if (patch && patch.day === d.day) {
          if (patch.sentence) q.sentence = patch.sentence;
          q.answer = patch.answer;
          q.hint = patch.hint;
          if (Array.isArray(patch.alternatives) && patch.alternatives.length) {
            q.alternatives = patch.alternatives.slice();
          }
          q.qidRev = qidRevisions[q.qid].rev;
          d.qidRev[q.qid] = qidRevisions[q.qid].rev;
          stats.semanticRevisionsApplied++;
        }
      });
    }

    // 2c. Sync title, titleShort, realistic estimatedMinutes, and <= 90w 30-second formula cheat-sheet (with pure-English {en,vi} examples!)
    d.title = pairedOdd.isExam
      ? `Tổng ôn mở rộng & Chữa đề: ${pairedOdd.title}`
      : `Thực hành & Ôn tập: ${pairedOdd.title}`;
    d.titleEn = pairedOdd.isExam
      ? `Comprehensive Drill: ${pairedOdd.titleEn}`
      : `Practice & Drill: ${pairedOdd.titleEn}`;
    d.dailyGoal = sanitizeDisplayDash(d.dailyGoal);
    d.titleShort = computeTitleShort(d);
    d.estimatedMinutes = pairedOdd.isExam ? 18 : 15;
    d.grammar = buildCrispEvenCheatSheet(pairedOdd);

    // 2d. Curated 18 post-exam situational dialogues (or synced expanded Odd dialogue lines on non-exam Even days)
    if (CURATED_POST_EXAM_DIALOGUES[d.day]) {
      d.dialogue = {
        titleVi: sanitizeDisplayDash(CURATED_POST_EXAM_DIALOGUES[d.day].titleVi),
        lines: CURATED_POST_EXAM_DIALOGUES[d.day].lines.map(l => ({
          speaker: sanitizeDisplayDash(l.speaker),
          en: sanitizeDisplayDash(l.en),
          vi: sanitizeDisplayDash(l.vi)
        }))
      };
      stats.postExamDialoguesCurated++;
    } else if (pairedOdd.dialogue && Array.isArray(pairedOdd.dialogue.lines)) {
      d.dialogue = {
        titleVi: sanitizeDisplayDash(`Tình huống thực hành & Chép chính tả: Ôn luyện Ngày ${pad2(pairedOdd.day)} (${pairedOdd.titleShort})`),
        lines: pairedOdd.dialogue.lines.slice(0, 6).map(l => ({
          speaker: sanitizeDisplayDash(l.speaker),
          en: sanitizeDisplayDash(l.en),
          vi: sanitizeDisplayDash(l.vi)
        }))
      };
    }

    // 2e. Build paired Odd prompt set so Even-Fill rewrites guarantee 0 collisions with Odd prompts
    const oddPromptSet = new Set();
    for (const [ofField, ofPart] of PART_SPECS) {
      (pairedOdd.exercises[ofField] || []).forEach(oq => {
        const raw = ofPart === 'mc' ? oq.q : ofPart === 'build' ? oq.answer : oq.sentence;
        if (raw) oddPromptSet.add(normPrompt(raw));
      });
    }

    const usedEvenPrompts = new Set();
    // Register MC, Build, Trans prompts first
    d.exercises.multipleChoice.forEach(q => {
      q.q = sanitizeDisplayDash(remapOddStaleText(q.q, d.day, remapLog, 'even.mc.q'));
      q.explanation = sanitizeDisplayDash(remapOddStaleText(q.explanation, d.day, remapLog, 'even.mc.explanation'));
      usedEvenPrompts.add(normPrompt(q.q));
    });
    d.exercises.sentenceBuild.forEach(q => {
      q.vi = sanitizeDisplayDash(remapOddStaleText(q.vi, d.day, remapLog, 'even.build.vi'));
      q.explanation = sanitizeDisplayDash(remapOddStaleText(q.explanation, d.day, remapLog, 'even.build.explanation'));
      usedEvenPrompts.add(normPrompt(q.answer));
    });
    d.exercises.transformation.forEach(q => {
      q.sentence = sanitizeDisplayDash(q.sentence);
      q.hint = sanitizeDisplayDash(remapOddStaleText(q.hint, d.day, remapLog, 'even.trans.hint'));
      usedEvenPrompts.add(normPrompt(q.sentence));
    });
    d.exercises.review.forEach(q => {
      q.sentence = sanitizeDisplayDash(remapOddStaleText(q.sentence, d.day, remapLog, 'even.review.sentence'));
      let h = remapOddStaleText(q.hint, d.day, remapLog, 'even.review.hint');
      if (h && h.includes('___')) {
        h = cleanCensoredHint(h, q.answer, d.reviewOfDay);
        stats.censoredHintsCleaned++;
      }
      if (hintLeaksAnswer(h, q.answer)) {
        h = `Ôn tập giãn cách kiến thức ngữ pháp đã học trước Ngày ${pad2(d.day)}.`;
      }
      q.hint = sanitizeDisplayDash(h);
      usedEvenPrompts.add(normPrompt(q.sentence));
    });

    // Clean all 200 Even-Day fillBlank 3-option parenthetical leaks + censored ___ hints
    d.exercises.fillBlank.forEach(q => {
      q.sentence = remapOddStaleText(q.sentence, d.day, remapLog, 'even.fill.sentence');
      if (rewriteLeakedEvenFillPrompt(q, oddPromptSet, usedEvenPrompts)) {
        stats.evenFillLeaksCleaned++;
      }
      q.sentence = sanitizeDisplayDash(q.sentence);
      usedEvenPrompts.add(normPrompt(q.sentence));

      let h = remapOddStaleText(q.hint, d.day, remapLog, 'even.fill.hint');
      if (h && h.includes('___')) {
        h = cleanCensoredHint(h, q.answer, d.reviewOfDay);
        stats.censoredHintsCleaned++;
      }
      if (hintLeaksAnswer(h, q.answer)) {
        h = `Áp dụng đúng quy tắc trọng tâm của Ngày ${pad2(d.reviewOfDay)} (${pairedOdd.titleShort}).`;
      }
      q.hint = sanitizeDisplayDash(h);
    });
  }

  stats.staleRefsRemapped = remapLog.length;
  return { curriculum, stats, remapLog, qidRevisions };
}

function serializeCurriculumJs(curriculum) {
  const daysCount = curriculum.days.length;
  const totalVocab = curriculum.meta.totalVocab;
  const totalQuestions = curriculum.meta.totalQuestions;
  const ver = curriculum.meta.contentVersion || '4.0.0';
  return `/* English Learning App - 180-Day A1 to B2 Curriculum Data (v${ver})
 * Generated by scripts/build-curriculum.js + scripts/v9-curriculum-patches.js
 * Total Days: ${daysCount} | Core Vocabulary: ${totalVocab} | Total Exercises: ${totalQuestions}
 */
(function (root) {
  'use strict';
  var ENGLISH_CURRICULUM = ${JSON.stringify(curriculum)};
  if (typeof window !== 'undefined') { window.ENGLISH_CURRICULUM = ENGLISH_CURRICULUM; }
  if (root && typeof root === 'object') { root.ENGLISH_CURRICULUM = ENGLISH_CURRICULUM; }
  if (typeof module !== 'undefined' && module.exports) { module.exports = ENGLISH_CURRICULUM; }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this));
`;
}

if (require.main === module) {
  const curFile = path.join(ROOT, 'data', 'curriculum.js');
  delete require.cache[require.resolve(curFile)];
  const cur = require(curFile);
  const { stats } = applyV9CurriculumPatches(cur);
  fs.writeFileSync(curFile, serializeCurriculumJs(cur), 'utf8');
  console.log('Applied v9 curriculum patches idempotently to data/curriculum.js:', {
    semanticRevisionsApplied: stats.semanticRevisionsApplied,
    staleRefsRemapped: stats.staleRefsRemapped,
    s14ExamplesUpgraded: stats.s14ExamplesUpgraded,
    s14BuildViAdded: stats.s14BuildViAdded,
    evenFillLeaksCleaned: stats.evenFillLeaksCleaned,
    censoredHintsCleaned: stats.censoredHintsCleaned,
    oddGenericHintsEnriched: stats.oddGenericHintsEnriched,
    postExamDialoguesCurated: stats.postExamDialoguesCurated,
    oddDialoguesExpanded: stats.oddDialoguesExpanded,
    oddPromptWeavesApplied: stats.oddPromptWeavesApplied,
    minOddCoreVocabCoverage: Math.min(...stats.oddCoreCoveragePcts.map(x => x.coveragePct))
  });
}

module.exports = {
  applyV9CurriculumPatches,
  serializeCurriculumJs,
  loadQidRevisions,
  textMatchesVocab,
  getQuestionSearchText,
  COLLISION_OUTLIER_WORDS,
  VERIFIED_BASE_DAY_MAP
};
