'use strict';

/**
 * Curated Vietnamese grammar explanations for all 360 Multiple Choice questions
 * in Base Days 1–30 (Odd Days 1–59), plus a syntactic structure-note helper
 * for sentenceBuild exercises across all 180 days.
 */

const MC_EXPLANATIONS_BY_BASE_DAY = {
  // Base Day 1 (Odd Day 1): Hiện tại đơn & Hiện tại tiếp diễn
  1: [
    'Dấu hiệu "Listen!" chỉ hành động đang diễn ra ngay lúc nói → dùng Hiện tại tiếp diễn (are singing).',
    'Dấu hiệu "every day" diễn tả thói quen lặp lại → dùng Hiện tại đơn; chủ ngữ số ít "My father" chia "goes".',
    'Dấu hiệu "At the moment" chỉ hành động đang diễn ra → dùng Hiện tại tiếp diễn (are enjoying).',
    'Động từ chỉ trạng thái "know" không chia tiếp diễn; sau trợ động từ "Do you" dùng động từ nguyên thể (know).',
    'Dấu hiệu "Look!" chỉ hành động đang xảy ra trước mắt → dùng Hiện tại tiếp diễn (are loading).',
    'Động từ chỉ sở thích "like" chia ở Hiện tại đơn với chủ ngữ số ít "She" → "likes".',
    'Dấu hiệu "now" + câu hỏi Wh- ở Hiện tại tiếp diễn → cấu trúc "What + are + you + V-ing?" (are / doing).',
    'Sau "are very" cần tính từ miêu tả tính cách người dân → "hospitable" (hiếu khách).',
    'Cấu trúc "enjoy + V-ing"; cụm từ "herd buffaloes" (chăn trâu) phù hợp ngữ cảnh nông thôn → "herding".',
    'Sau "is" cần tính từ miêu tả phong cảnh đẹp như tranh → "picturesque".'
  ],

  // Base Day 2 (Odd Day 3): Quá khứ đơn & Quá khứ tiếp diễn (When / While)
  2: [
    'Sau "While" diễn tả hành động đang diễn ra trong quá khứ thì hành động khác xen vào → dùng Quá khứ tiếp diễn (was walking).',
    'Có mốc giờ cụ thể trong quá khứ "at 9 PM last night" → dùng Quá khứ tiếp diễn (were / doing).',
    'Hành động ngắn bất ngờ xen vào hành động đang diễn ra ("were harvesting") → dùng Quá khứ đơn (started).',
    'Hai hành động xảy ra song song trong quá khứ với "While" → cả hai vế chia Quá khứ tiếp diễn (was doing).',
    'Hành động đang diễn ra khi mất điện ("when the lights went out") → dùng Quá khứ tiếp diễn (was reading).',
    'Hành động đang ăn tối khi có điện thoại gọi đến ("when you called") → dùng Quá khứ tiếp diễn (were having).',
    'Thói quen lặp lại trong quá khứ ("every day last summer") → dùng Quá khứ đơn (rode).',
    'Hỏi về hành động đang diễn ra tại thời điểm giáo viên bước vào → dùng Quá khứ tiếp diễn (were / doing).',
    'Dấu hiệu kéo dài suốt một khoảng trong quá khứ "all morning yesterday" → dùng Quá khứ tiếp diễn (were playing).',
    'Sau "While" nhấn mạnh quá trình đang sửa xe trong quá khứ → dùng Quá khứ tiếp diễn (was fixing).'
  ],

  // Base Day 3 (Odd Day 5): Tương lai đơn (Will) & Tương lai gần (Be going to)
  3: [
    'Dự đoán dựa trên bằng chứng nhìn thấy ngay trước mắt ("Look at that car!") → dùng "is going to crash".',
    'Lời hứa với "I promise" → luôn dùng Tương lai đơn "will + V" (will help).',
    'Kế hoạch đã có sự chuẩn bị trước ("have already bought seeds") → dùng "are going to plant".',
    'Dự đoán mang tính chủ quan sau "I think" → dùng Tương lai đơn (will live).',
    'Quyết định tức thời ngay tại thời điểm nói (người B đề nghị giúp ngay) → dùng "will".',
    'Dự định đã lên kế hoạch và đặt vé trước ("already booked") → dùng "is going to".',
    'Lời hứa phủ định ("Đừng lo, tôi sẽ không quên") → dùng "won\'t".',
    'Lời mời hoặc câu hỏi lịch sự về tương lai → dùng "Will you + V?".',
    'Dự đoán có căn cứ trực tiếp ("dark clouds" — mây đen) → dùng "is going to".',
    'Quyết định đã chốt từ trước ("have decided") với chủ ngữ số nhiều "We" → dùng "are not going to".'
  ],

  // Base Day 4 (Odd Day 7): Thì Hiện tại hoàn thành (Present Perfect)
  4: [
    '"3 years" là khoảng thời gian → dùng "for" (for + khoảng thời gian).',
    '"2019" là mốc thời gian cụ thể → dùng "since" (since + mốc thời gian).',
    'Trong câu hỏi trải nghiệm ở Hiện tại hoàn thành → dùng "ever" (Have you ever + V3?).',
    'Ở cuối câu phủ định Hiện tại hoàn thành ("chưa hoàn thành") → dùng "yet".',
    'Chủ ngữ số ít "She" + "already" ở Hiện tại hoàn thành → "has + already + V3" (has / submitted).',
    'Hành động vừa mới xảy ra ("only 5 minutes") → dùng "just" đứng sau "have".',
    'Câu hỏi Hiện tại hoàn thành với chủ ngữ ngôi thứ 3 số ít "he" → dùng trợ động từ "Has".',
    'Cuối câu phủ định Hiện tại hoàn thành mang nghĩa "chưa" → dùng "yet".',
    '"she was 10" là một mệnh đề mốc thời gian quá khứ → dùng "since".',
    'Chủ ngữ số nhiều "They" ở Hiện tại hoàn thành → dùng trợ động từ "have".'
  ],

  // Base Day 5 (Odd Day 9): Bài thi Cột mốc 1 (20 câu)
  5: [
    'Cụm "By this time tomorrow" chỉ hành động hoàn tất trước một mốc tương lai → dùng Tương lai hoàn thành (will have finished).',
    'Dấu hiệu "since + mệnh đề quá khứ" → dùng Hiện tại hoàn thành (have known).',
    'Hỏi hành động đang diễn ra khi điện thoại reo ("when the phone rang") → dùng Quá khứ tiếp diễn (were / doing).',
    'Có dấu hiệu rõ ràng trước mắt ("dark clouds") → dùng Tương lai gần (is going to).',
    'Lời hứa phủ định với "I promise" → dùng "won\'t".',
    'Trải nghiệm "three times this year" (đã đi và đã về) → dùng Hiện tại hoàn thành "has been" (khác "has gone" là vẫn đang ở đó).',
    'Trạng từ tần suất "usually" chỉ thói quen hằng ngày → dùng Hiện tại đơn (does).',
    'Mốc thời gian đã chấm dứt trong quá khứ "last week" → dùng Quá khứ đơn (bought).',
    'Hai hành động song song trong quá khứ sau "While" → dùng Quá khứ tiếp diễn (was studying).',
    'Hành động vừa dừng lại và để lại kết quả ở hiện tại ("because it is raining") → dùng Hiện tại hoàn thành (have stopped).',
    'Dấu hiệu "since 2019" → dùng Hiện tại hoàn thành (have lived).',
    'Hành động ngắn xen vào quá trình đang đi học ("While Nam was walking") → dùng Quá khứ đơn (found).',
    'Dấu hiệu "Look!" chỉ sự việc đang diễn ra ngay lúc nói → dùng Hiện tại tiếp diễn (is coming).',
    'Kế hoạch đã được chuẩn bị sẵn ("prepared plan") → dùng Tương lai gần (are going to start).',
    'Thói quen lặp lại "every evening" với chủ ngữ số ít "She" → dùng Hiện tại đơn (does).',
    'Dự đoán cá nhân sau "I think" → dùng Tương lai đơn (will).',
    'Hành động mất điện bất ngờ cắt ngang lúc đang xem phim → dùng Quá khứ đơn (went out).',
    'Trạng từ "never" đặt giữa "has" và "V3" diễn tả chưa từng trải nghiệm điều gì → chọn "never".',
    'Viết lại từ "started + V-ing + ago" sang Hiện tại hoàn thành có "for 2 years" → dùng "has learned".',
    'Dấu hiệu "Listen!" chỉ hành động đang diễn ra ngay bây giờ → dùng Hiện tại tiếp diễn (is talking).'
  ],

  // Base Day 6 (Odd Day 11): Động từ chỉ sở thích + V-ing / to V
  6: [
    'Động từ "fancy" (thích) chỉ đi với danh động từ V-ing → "buying".',
    'Cấu trúc "don\'t mind + V-ing" (không phiền làm gì) → chọn "working".',
    'Động từ "detest" (cực ghét) luôn đi kèm V-ing → chọn "cleaning".',
    'Cấu trúc "would like + to V" (muốn làm gì một cách lịch sự) → chọn "to have".',
    'Cụm tính từ cố định "be hooked on + V-ing/N" (say mê, nghiện) → chọn giới từ "on".',
    'Cụm tính từ cố định "be addicted to + N/V-ing" (nghiện cái gì) → chọn giới từ "to".',
    'Động từ "adore" (yêu thích) luôn đi kèm V-ing → chọn "hanging out".',
    'Cấu trúc so sánh sở thích "prefer V-ing to V-ing" → vế sau là "to reading", nên vế trước phải là "watching TV".',
    'Động từ "hate" đi với V-ing (hoặc to V); trong các lựa chọn chỉ có "waking" đúng dạng ngữ pháp.',
    'Cấu trúc "Would you love + to V?" (lời mời lịch sự) → chọn "to come".'
  ],

  // Base Day 7 (Odd Day 13): So sánh hơn & So sánh nhất
  7: [
    'So sánh nhất đi kèm "I have ever read" với tính từ dài "interesting" → dùng "the most interesting".',
    'Có "than" (so sánh hơn); trạng từ ngắn "fast" thêm đuôi "-er" → "faster".',
    'Có "than" với tính từ dài 2 âm tiết trở lên "peaceful" → dùng "more peaceful".',
    'So sánh nhất trong phạm vi "in your class" với tính từ ngắn "smart" → dùng "the smartest".',
    'Có "than"; tính từ bất quy tắc "bad" chuyển sang so sánh hơn là "worse".',
    'Có "than"; trạng từ ngắn "hard" chia so sánh hơn là "harder" (không dùng "more hard").',
    'Có "than" với tính từ dài "difficult" → thêm "more" phía trước tính từ.',
    'So sánh nhất trong phạm vi "in the world" với tính từ ngắn "high" → dùng "the highest".',
    'Cấu trúc đặc biệt "Of the two + N, S + be + the + so sánh hơn" → dùng "the prettier".',
    'Có "than" với trạng từ dài "carefully" → dùng "more" (more carefully than).'
  ],

  // Base Day 8 (Odd Day 15): Mạo từ A, An, The và Mạo từ rỗng
  8: [
    'Nhắc đến một con mèo và một con chó lần đầu tiên, danh từ đếm được số ít bắt đầu bằng phụ âm → dùng "a / a".',
    '"Sun" (Mặt Trời) là vật thể duy nhất → bắt buộc dùng mạo từ xác định "The".',
    'Cấu trúc chỉ phương tiện đi lại "by + phương tiện" (by bus) → không dùng mạo từ (rỗng).',
    'Trước danh từ nghề nghiệp số ít "engineer" bắt đầu bằng nguyên âm /e/ → dùng "an".',
    'Trước tên môn thể thao ("play football") → không dùng mạo từ (rỗng).',
    'Trước tên khu vực địa lý "Southeast Asia" → không dùng mạo từ (rỗng).',
    '"Hour" có âm "h" câm, phát âm bắt đầu bằng nguyên âm /aʊ/ → dùng "an".',
    'Danh từ "girl" đã được xác định cụ thể bởi cụm "standing over there" → dùng "the".',
    'Trước tên đại dương ("Pacific Ocean") → luôn dùng mạo từ "The".',
    'Trước tên các bữa ăn hằng ngày ("have breakfast/lunch/dinner") → không dùng mạo từ (rỗng).'
  ],

  // Base Day 9 (Odd Day 17): Từ để hỏi & Câu hỏi đuôi
  9: [
    'Câu trả lời "Twice a week" chỉ tần suất → dùng từ để hỏi "How often".',
    'Câu trả lời "Taylor Swift" chỉ người → dùng từ để hỏi "Who".',
    'Vế đầu khẳng định ở Hiện tại đơn ("You like") → câu hỏi đuôi phủ định mượn "don\'t you".',
    'Vế đầu phủ định ở Quá khứ đơn ("didn\'t go") → câu hỏi đuôi khẳng định "did she".',
    'Ngoại lệ quan trọng của câu hỏi đuôi: "I am ..." (khẳng định) → đuôi luôn là "aren\'t I?".',
    'Ngoại lệ: câu đề nghị bắt đầu bằng "Let\'s ..." → câu hỏi đuôi luôn là "shall we?".',
    'Ngoại lệ: câu mệnh lệnh phủ định "Don\'t + V" → câu hỏi đuôi luôn là "will you?".',
    '"Money" là danh từ không đếm được → hỏi số lượng dùng "How much".',
    'Vế đầu khẳng định ở Hiện tại hoàn thành ("have finished") → câu hỏi đuôi phủ định "haven\'t they".',
    'Vế đầu khẳng định với động từ to be "is" và chủ ngữ "Mary" → câu hỏi đuôi "isn\'t she".'
  ],

  // Base Day 10 (Odd Day 19): Bài thi Cột mốc 2 (20 câu)
  10: [
    'Động từ "adore" (yêu thích) luôn theo sau bởi V-ing → chọn "reading".',
    'So sánh nhất trong phạm vi "in our class" với tính từ dài "beautiful" → dùng "the most beautiful".',
    'Có "than"; trạng từ ngắn "hard" chia so sánh hơn là "harder".',
    '"Umbrella" là danh từ đếm được số ít bắt đầu bằng nguyên âm /ʌ/ → dùng "an".',
    '"Sun" là vật thể duy nhất trong tự nhiên → dùng mạo từ "The".',
    'Vế đầu khẳng định ở Hiện tại đơn ("You like") → câu hỏi đuôi phủ định dùng trợ động từ "don\'t".',
    'Vế đầu phủ định ở Quá khứ đơn ("didn\'t go") → câu hỏi đuôi khẳng định dùng "did".',
    'Câu trả lời "Twice a month" chỉ tần suất → dùng "How often".',
    'Cấu trúc "would like + to V" → chọn "to have".',
    'Động từ "detest" (cực ghét) đi kèm V-ing → chọn "waking".',
    'Có "than"; tính từ 2 âm tiết tận cùng "-y" ("busy") đổi "y → ier" → "busier".',
    'Trước tên môn thể thao ("play football") → không dùng mạo từ (rỗng).',
    'Ngoại lệ câu hỏi đuôi: "I am ..." → đuôi phủ định dùng "aren\'t" (aren\'t I?).',
    'Ngoại lệ câu hỏi đuôi: "Let\'s ..." → đuôi dùng "shall" (shall we?).',
    'Câu trả lời "Mr. Brown" là tên người → dùng "Who".',
    'Cụm tính từ cố định "be addicted to + V-ing/N" → chọn giới từ "to".',
    'Trước tính từ so sánh nhất ("worst") → bắt buộc dùng mạo từ "the".',
    'Có "than"; so sánh hơn chỉ khoảng cách của "far" là "farther".',
    'Sự thật hiển nhiên (nước sôi ở 100 độ) với chủ ngữ không đếm được "Water" → Hiện tại đơn "boils".',
    'Câu mệnh lệnh phủ định "Don\'t ..." → câu hỏi đuôi luôn dùng "will" (will you?).'
  ],

  // Base Day 11 (Odd Day 21): Câu đơn, Câu ghép & Câu phức
  11: [
    'Hai mệnh đề mang nghĩa tương phản (muốn mua xe nhưng không đủ tiền) → dùng liên từ "but".',
    'Hai mệnh đề tương phản (trời mưa nhưng vẫn đá bóng) và liên từ đứng đầu câu → dùng "Although".',
    'Mệnh đề sau là kết quả của mệnh đề trước (học chăm nên đỗ dễ dàng) → dùng "so".',
    'Đưa ra hai lựa chọn ("trà hay cà phê") → dùng liên từ "or".',
    'Mệnh đề sau nêu nguyên nhân (vì cô ấy bị ốm) → dùng "because".',
    'Hai tính từ mang sắc thái đối lập (đẹp nhưng đắt) → dùng "but".',
    'Tương phản giữa giàu có và không hạnh phúc → dùng liên từ nhượng bộ "Although".',
    'Bổ sung hai thông tin song song không đối lập mạnh → dùng "and".',
    'Nêu lý do đi ngủ sớm (vì mệt) → dùng "because".',
    'Nối hai phương án lựa chọn (đi biển hoặc ở nhà) → dùng "or".'
  ],

  // Base Day 12 (Odd Day 23): Động từ khuyết thiếu Should, Must & Have to
  12: [
    'Đưa ra lời khuyên tốt cho sức khỏe (nên đánh răng 2 lần/ngày) → dùng "should".',
    'Nghĩa vụ bắt buộc do quy định bên ngoài ("It\'s the rule") → dùng "have to".',
    'Sự cấm đoán nghiêm ngặt (không được phép hút thuốc trong bệnh viện) → dùng "mustn\'t".',
    'Không cần thiết phải làm gì ("ngày mai là ngày lễ") → dùng "don\'t have to" (khác "mustn\'t" là cấm).',
    'Nghĩa vụ cấp thiết xuất phát từ trách nhiệm cá nhân ("My boss needs it") → dùng "must".',
    'Lời khuyên không nên làm điều có hại (không nên ăn quá nhiều đồ ăn vặt) → dùng "shouldn\'t".',
    'Diễn tả sự không bắt buộc ("if he doesn\'t want to") với ngôi thứ 3 số ít "He" → dùng "doesn\'t have to".',
    'Điều bị cấm theo luật giao thông (đèn đỏ không được băng qua đường) → dùng "mustn\'t".',
    'Lời khuyên nên làm trong lớp học (nên lắng nghe giáo viên) → dùng "should".',
    'Tự khuyên bản thân sau "I think" → dùng "should".'
  ],

  // Base Day 13 (Odd Day 25): Câu điều kiện Loại 1 & Unless
  13: [
    'Câu điều kiện loại 1: mệnh đề If chia Hiện tại đơn; chủ ngữ "it" → "rains" (không dùng "will" trong mệnh đề If).',
    'Mệnh đề If của điều kiện loại 1 chia Hiện tại đơn; chủ ngữ "you" → "study".',
    'Mệnh đề chính dùng "will call" → mệnh đề If chia Hiện tại đơn (have).',
    '"Unless = If ... not" (Nếu bạn không nhanh lên, bạn sẽ lỡ tàu) → dùng "Unless".',
    'Điều kiện loại 1 dạng phủ định trong mệnh đề If với chủ ngữ "she" → dùng "doesn\'t hurry".',
    'Mệnh đề If chia Hiện tại đơn; chủ ngữ số ít "the weather" → "is".',
    'Sau "Unless" (đã mang nghĩa phủ định) luôn chia động từ khẳng định ở Hiện tại đơn → "tries".',
    'Mệnh đề If chia Hiện tại đơn ("invite") → mệnh đề chính điều kiện loại 1 dùng "will + V" (will go).',
    'Câu hỏi ở mệnh đề chính của điều kiện loại 1 → dùng trợ động từ "will".',
    'Sự thật hiển nhiên / quy luật tự nhiên (điều kiện loại 0) → cả hai vế chia Hiện tại đơn (get).'
  ],

  // Base Day 14 (Odd Day 27): Câu điều kiện Loại 2
  14: [
    'Câu điều kiện loại 2 (mệnh đề chính có "would buy") → mệnh đề If chia Quá khứ đơn (had).',
    'Cấu trúc khuyên nhủ ở điều kiện loại 2: luôn ưu tiên dùng "were" cho mọi ngôi → "If I were you".',
    'Mệnh đề If chia Quá khứ đơn ("saw") → mệnh đề chính câu hỏi điều kiện loại 2 dùng "would".',
    'Mệnh đề If chia Quá khứ đơn ("knew") → mệnh đề chính điều kiện loại 2 dùng "would + V" (would send).',
    'Mệnh đề chính có "would buy" → mệnh đề If chia Quá khứ đơn (had).',
    'Giả định trái với thực tế hiện tại ("nếu tôi có cánh") → mệnh đề If chia Quá khứ đơn (had).',
    'Giả định trái với thực tế đang nắng ("but it\'s sunny now") → mệnh đề If chia Quá khứ đơn (rained).',
    'Mệnh đề chính có "would help" → mệnh đề If chia Quá khứ đơn (knew).',
    'Động từ to be trong mệnh đề If điều kiện loại 2 chuẩn mực dùng "were" cho mọi ngôi → "were".',
    'Mệnh đề If có "had" → mệnh đề chính điều kiện loại 2 dùng "would".'
  ],

  // Base Day 15 (Odd Day 29): Bài thi Cột mốc 3 (20 câu)
  15: [
    'Hai vế mang nghĩa tương phản (muốn ra ngoài nhưng trời mưa) → dùng "but".',
    'Liên từ đứng đầu câu nối hai vế tương phản (dù mệt vẫn làm xong việc) → dùng "Although".',
    'Bắt buộc theo luật giao thông (đèn đỏ phải dừng lại) → dùng "must".',
    'Không cần thiết phải làm gì vào Chủ nhật → dùng "don\'t have to".',
    'Điều kiện loại 1 (mệnh đề chính "will stay") → mệnh đề If chia Hiện tại đơn "rains".',
    'Điều kiện loại 1 (mệnh đề chính "will call") → mệnh đề If chia Hiện tại đơn "have".',
    'Cấu trúc điều kiện loại 2 khuyên nhủ chuẩn mực → "If I were you".',
    'Điều kiện loại 2 (mệnh đề If có "had") → mệnh đề chính dùng "would".',
    'Mệnh đề sau nêu kết quả (lỡ tàu nên bị muộn họp) → dùng "so".',
    'Mệnh đề sau nêu nguyên nhân (ở nhà vì bị ốm) → dùng "because".',
    'Cấm đoán theo pháp luật ("against the law") → dùng "mustn\'t".',
    'Lời khuyên nhẹ nhàng sau "I think" → dùng "should".',
    'Điều kiện khẳng định (Nếu bạn học chăm, bạn sẽ đỗ) → dùng "If".',
    'Điều kiện phủ định (Nếu không nhanh lên, bạn sẽ lỡ xe buýt) → dùng "Unless".',
    'Mệnh đề If có "were" → mệnh đề chính điều kiện loại 2 dùng "would".',
    'Mệnh đề If chia Quá khứ đơn ("knew") → mệnh đề chính điều kiện loại 2 dùng "would send".',
    'Hai vế nêu sở thích trái ngược nhau (cà phê vs trà) → dùng "but".',
    'Hai tính cách tương phản (thông minh nhưng rất lười) → dùng "but".',
    'Lời khuyên hợp lý (nên làm xong bài tập trước khi chơi) → dùng "should".',
    'Điều kiện loại 2 (mệnh đề chính "would visit") → mệnh đề If chia Quá khứ đơn "had".'
  ],

  // Base Day 16 (Odd Day 31): Thể bị động Hiện tại & Quá khứ
  16: [
    'Sự thật hiện tại, chủ ngữ "English" chịu tác động → Bị động Hiện tại đơn (is spoken).',
    'Có mốc quá khứ "in 1876" và "by Alexander Graham Bell" → Bị động Quá khứ đơn (was invented).',
    'Dấu hiệu "Look! ... right now" + chủ ngữ vật "The main hall" → Bị động Hiện tại tiếp diễn (is being decorated).',
    'Thói quen/sự việc lặp lại "every year", chủ ngữ số nhiều "stilt houses" → Bị động Hiện tại đơn (are built).',
    'Hành động đang được sửa khi chúng tôi đến ("When we arrived") → Bị động Quá khứ tiếp diễn (was being repaired).',
    'Dấu hiệu "last month" + chủ ngữ số nhiều "conical hats" → Bị động Quá khứ đơn (were made).',
    'Sự thật hiển nhiên, chủ ngữ không đếm được "Rice" → Bị động Hiện tại đơn (is cultivated).',
    'Câu hỏi bị động có "yesterday afternoon" với chủ ngữ số ít "the match" → "was / cancelled".',
    'Dấu hiệu "every Friday" + chủ ngữ số nhiều "The classrooms" → Bị động Hiện tại đơn (are cleaned).',
    'Mốc lịch sử "in 1492" + "by Christopher Columbus" → Bị động Quá khứ đơn (was discovered).'
  ],

  // Base Day 17 (Odd Day 33): Thể bị động HTHT, Tương lai & Modal Verbs
  17: [
    'Dấu hiệu tương lai "tomorrow morning" + chủ ngữ vật "results" → Bị động Tương lai đơn (will be announced).',
    'Bị động với động từ khuyết thiếu "must" → cấu trúc "must + be + V3/ed" (be returned).',
    'Dấu hiệu "since last year" + chủ ngữ số nhiều "stations" → Bị động Hiện tại hoàn thành (have been built).',
    'Bị động với "should" → cấu trúc "should + be + V3/ed" (be kept).',
    'Kết quả hiện tại (trận đấu đã bị hoãn vì bão) với chủ ngữ số ít → Bị động Hiện tại hoàn thành (has been postponed).',
    'Bị động của "be going to" → cấu trúc "is going to + be + V3/ed" (be constructed).',
    'Câu hỏi bị động với "Can" → "Can + S + be + V3/ed?" (be fixed).',
    'Dấu hiệu "yet" + câu hỏi bị động Hiện tại hoàn thành với chủ ngữ số nhiều "parcels" → "Have / been delivered".',
    'Bị động với "should" → "should + be + V3/ed" (be reduced).',
    'Dấu hiệu tương lai "next Friday" + chủ ngữ vật "A welcome party" → Bị động Tương lai đơn (will be held).'
  ],

  // Base Day 18 (Odd Day 35): Câu tường thuật Câu kể
  18: [
    'Động từ tường thuật ở quá khứ ("said") → lùi thì Hiện tại đơn sang Quá khứ đơn (was).',
    'Tường thuật có "the following weekend" (từ "next weekend") → lùi "will" thành "would" (would visit).',
    'Tường thuật lùi Hiện tại tiếp diễn ("am doing") thành Quá khứ tiếp diễn ("was doing") và đổi "now" → "then".',
    'Phía sau có tân ngữ chỉ người "me" → phải dùng "told + O" (không dùng "said me").',
    'Tường thuật lùi Hiện tại hoàn thành ("have lived for ten years") thành Quá khứ hoàn thành (had lived).',
    'Trong câu tường thuật, trạng từ "yesterday" bắt buộc đổi thành "the day before".',
    'Động từ tường thuật ở quá khứ ("said") → lùi "can" thành "could".',
    'Trong câu tường thuật chỉ nghĩa vụ, "must" lùi thành "had to".',
    'Lùi thì Hiện tại đơn phủ định ("don\'t like") sang Quá khứ đơn phủ định ("didn\'t like").',
    'Trong câu tường thuật, "next week" đổi thành "the following week".'
  ],

  // Base Day 19 (Odd Day 37): Câu tường thuật Câu hỏi
  19: [
    'Tường thuật câu hỏi Yes/No → dùng từ nối "if" hoặc "whether" sau "asked me".',
    'Dấu hiệu "the previous summer" (từ "last summer") → lùi Quá khứ đơn thành Quá khứ hoàn thành (had gone).',
    'Tường thuật câu hỏi Wh- với chủ ngữ "he" và động từ tường thuật "asked" → lùi thì về Quá khứ đơn (was).',
    'Lùi thì Hiện tại đơn ("Do you speak") sang Quá khứ đơn khẳng định (spoke), bỏ trợ động từ "did".',
    'Câu hỏi tường thuật giữ trật tự câu kể (S + V) và lùi thì về Quá khứ đơn → "opened" (không đảo "did").',
    'Tường thuật câu hỏi Yes/No → dùng "whether" (tương đương "if").',
    'Câu hỏi tường thuật KHÔNG đảo ngữ: dùng trật tự "Wh- + S + V(lùi thì)" → "she was going".',
    'Trật tự câu kể sau "how far" và lùi thì → "it was" (không dùng "was it").',
    'Động từ tường thuật "asked" ở quá khứ → lùi "can" thành "could".',
    'Tường thuật câu hỏi Quá khứ đơn: lùi thành Quá khứ hoàn thành và giữ trật tự S + V → "he had paid".'
  ],

  // Base Day 20 (Odd Day 39): Bài thi Cột mốc 4 (20 câu)
  20: [
    'Mốc quá khứ "in 1070" + chủ ngữ vật "The Temple of Literature" → Bị động Quá khứ đơn (was built).',
    'Dấu hiệu "Look! ... right now" + chủ ngữ vật "The stage" → Bị động Hiện tại tiếp diễn (is being set up).',
    'Dấu hiệu "since 2021" + chủ ngữ số nhiều "books" → Bị động Hiện tại hoàn thành (have been translated).',
    'Quy định chung ở hiện tại + chủ ngữ "All passengers" chịu tác động → Bị động Hiện tại đơn (are required).',
    'Dấu hiệu tương lai "next Monday" + chủ ngữ "The winners" được công bố → Bị động Tương lai đơn (will be announced).',
    'Bị động sau modal verb "must" → "must + be + V3/ed" (be switched).',
    'Hành động mái nhà đang được sửa trong quá khứ ("While ... leaked") → Bị động Quá khứ tiếp diễn (was being repaired).',
    'Sự thật chung ở hiện tại, "Vietnamese pho" là chủ ngữ số ít chịu tác động → Bị động Hiện tại đơn (is enjoyed).',
    'Phía sau có tân ngữ "me" + "that" → dùng "told" (không dùng "said me").',
    'Dấu hiệu "the previous night" trong câu tường thuật → lùi Quá khứ đơn sang Quá khứ hoàn thành (had finished).',
    'Câu tường thuật đổi "next week" thành "the following week" (không giữ "tomorrow" hay "next week").',
    'Tường thuật câu hỏi Yes/No → dùng từ nối "whether" (hoặc "if").',
    'Dấu hiệu "the day before" (từ "yesterday") → lùi Quá khứ đơn thành Quá khứ hoàn thành (had been).',
    'Câu hỏi tường thuật giữ trật tự câu kể (S + V), không đảo trợ động từ → "I spent".',
    'Trong câu tường thuật, "must" chuyển thành "had to" khi lùi thì.',
    'Câu hỏi tường thuật giữ trật tự S + V ("the ticket cost"), không đảo ngữ "did".',
    'Bị động sau modal verb "Can" → "Can + S + be + V3/ed?" (be filled out).',
    'Tường thuật với "asked" ở quá khứ → lùi "can" thành "could".',
    'Bị động của "be going to" → "is going to + be + V3/ed" (be opened).',
    'Câu hỏi tường thuật sau "wanted to know" lùi thì Hiện tại đơn về Quá khứ đơn và không đảo "did" → "closed".'
  ],

  // Base Day 21 (Odd Day 41): Thì Tương lai tiếp diễn
  21: [
    'Dấu hiệu "At this time tomorrow" chỉ hành động đang diễn ra tại một thời điểm xác định ở tương lai → dùng "will be taking".',
    'Mốc giờ cụ thể tương lai "at 8 PM tonight" → dùng Tương lai tiếp diễn (will be watching).',
    'Câu hỏi về hành động đang diễn ra lúc "10 AM next Sunday" → "What + will + S + be + V-ing?" (will / be doing).',
    'Dấu hiệu "This time next month" → dùng Tương lai tiếp diễn (will be sunbathing).',
    'Hành động đang chờ sẵn tại thời điểm bạn tới nhà ga ngày mai → dùng Tương lai tiếp diễn (will be waiting).',
    'Mô tả bối cảnh đang diễn ra ở mốc tương lai "In fifty years\' time" → dùng Tương lai tiếp diễn (will be living).',
    'Lịch học đang diễn ra đúng thời điểm "at 6 PM tomorrow" → dùng Tương lai tiếp diễn (will be having).',
    'Câu hỏi hành động kéo dài suốt buổi sáng mai ("all morning tomorrow") → "Will + S + be + V-ing?" (Will / be testing).',
    'Mốc giờ cụ thể tương lai "Tomorrow afternoon at 3 o\'clock" → dùng Tương lai tiếp diễn (will be presenting).',
    'Dấu hiệu "at this time next year" → dùng Tương lai tiếp diễn (will be taking).'
  ],

  // Base Day 22 (Odd Day 43): Động từ khuyết thiếu chỉ sự suy đoán
  22: [
    'Dự đoán khả năng không chắc chắn (có thể mưa chiều nay) → dùng "might".',
    'Suy luận logic gần như chắc chắn ở hiện tại (học liên tục 6 tiếng → chắc hẳn rất mệt) → dùng "must".',
    'Suy luận điều chắc chắn KHÔNG THỂ xảy ra (Nam đang trên máy bay) → dùng "can\'t".',
    'Không chắc chắn ("I\'m not sure") → dùng "might" diễn tả khả năng xảy ra.',
    'Cảnh báo khả năng nguy hiểm có thể xảy ra (nấm này có thể có độc) → dùng "could".',
    'Phỏng đoán chưa chắc chắn ("I don\'t know") → dùng "may".',
    'Suy luận có bằng chứng rõ ràng (lái Ferrari, ở biệt thự → chắc hẳn rất giàu) → dùng "must".',
    'Chưa quyết định ("haven\'t decided") → dùng "might" diễn tả khả năng có thể chọn.',
    'Suy luận chắc chắn không thể (vừa ngủ 10 tiếng thì không thể buồn ngủ) → dùng "can\'t".',
    'Suy đoán phủ định chưa chắc chắn ("có lẽ không mang theo điện thoại") → dùng "might" (might not + V).'
  ],

  // Base Day 23 (Odd Day 45): Used to + V & Be/Get used to + V-ing
  23: [
    'Thói quen trong quá khứ nay không còn ("when she was young") + động từ nguyên thể "dye" → dùng "used to".',
    'Cấu trúc "be used to + V-ing" (đã quen với việc làm gì) → chọn "taking".',
    'Thể phủ định của "used to" là "didn\'t + use to + V" (bỏ "d") → chọn "use to".',
    'Cấu trúc "get used to + V-ing" (dần quen với việc làm gì) → chọn "driving".',
    'Cấu trúc "There used to be ..." (trước đây từng có) → chọn "used to".',
    'Thể nghi vấn của "used to" mượn trợ động từ quá khứ "Did" → "Did you use to ...?".',
    'Cấu trúc "be used to + V-ing" (quen với việc trực đêm) → chọn "working".',
    'Cấu trúc "used to + V(bare)" (đã từng làm gì trong quá khứ) → chọn "go".',
    'Cấu trúc "get used to + V-ing" (sớm quen với việc nói trước đám đông) → chọn "speaking".',
    'Cấu trúc "be not used to + V-ing" (chưa quen ăn đồ cay) → chọn "eating".'
  ],

  // Base Day 24 (Odd Day 47): Cụm động từ thông dụng
  24: [
    '"take off" nghĩa là cởi ra (giày dép, quần áo), phù hợp trước khi vào nhà sàn.',
    '"look after" nghĩa là chăm sóc, trông nom (khu vườn khi hàng xóm đi vắng).',
    '"put off" nghĩa là trì hoãn (buổi hòa nhạc ngoài trời vì mưa to).',
    'Cấu trúc cố định "look forward to + V-ing" (mong đợi làm gì) → chọn "visiting".',
    '"turn down" nghĩa là vặn nhỏ âm lượng (để tập trung học bài).',
    'Với cụm động từ tách được có tân ngữ là đại từ "it", đại từ PHẢI đứng giữa → "look it up".',
    '"run out of" nghĩa là hết, cạn kiệt (hết đường, cần mua thêm).',
    '"give up" nghĩa là từ bỏ thói quen (bỏ thuốc lá để cải thiện sức khỏe).',
    '"take off" còn có nghĩa là cất cánh (dùng cho máy bay tại sân bay).',
    'Cụm "get on well with sb" nghĩa là hòa hợp, thân thiện với ai → chủ ngữ "she" chia "gets on".'
  ],

  // Base Day 25 (Odd Day 49): Bài thi Cột mốc 5 (20 câu)
  25: [
    'Mốc giờ tương lai cụ thể "At 10 AM tomorrow" → dùng Tương lai tiếp diễn (will be taking).',
    'Khoảng giờ cụ thể tối nay "between 7 and 8 PM tonight" → dùng Tương lai tiếp diễn (will be having).',
    'Dấu hiệu "This time next month" → dùng Tương lai tiếp diễn (will be traveling).',
    'Dự đoán khả năng không chắc chắn (trời có thể trở lạnh) → dùng "might".',
    'Suy luận chắc chắn có căn cứ (vừa chạy 42 km → chắc hẳn kiệt sức) → dùng "must".',
    'Suy luận chắc chắn không thể (ông Brown đã chuyển sang Canada) → dùng "can\'t".',
    'Phỏng đoán chưa chắc chắn ("I\'m not sure") → dùng "may".',
    'Thói quen đã qua thời đại học + V(bare) "play" → dùng "used to".',
    'Phủ định của "used to" là "didn\'t use to" (không thêm "d") → chọn "use to".',
    'Cấu trúc "be used to + V-ing" (đã quen lái xe bên trái) → chọn "driving".',
    'Cấu trúc "get used to + V-ing" (quen với việc sống ở ký túc xá) → chọn "living".',
    'Câu hỏi của "There used to be" mượn trợ động từ "Did" → "Did there use to be...?".',
    '"put off" nghĩa là hoãn lại (hoãn buổi dã ngoại vì bão).',
    '"look after" nghĩa là trông nom, chăm sóc (chú chó khi chủ đi công tác).',
    'Cụm "look forward to + V-ing" → chọn "hearing".',
    '"run out of" nghĩa là hết sạch (máy in hết mực).',
    '"turn off" nghĩa là tắt thiết bị điện (tắt tivi khi không ai xem).',
    '"turn down" mang nghĩa từ chối (từ chối lời mời làm việc).',
    'Đại từ tân ngữ "it" bắt buộc đứng giữa động từ và tiểu từ → "look it up".',
    '"break down" nghĩa là bị hỏng hóc (xe ô tô hỏng trên cao tốc) → Quá khứ đơn "broke down".'
  ],

  // Base Day 26 (Odd Day 51): Danh động từ & Động từ nguyên thể nâng cao
  26: [
    'Động từ "suggest" luôn đi với V-ing (suggest + V-ing) → chọn "having".',
    'Động từ "decide" đi với to-infinitive (decide + to V) → chọn "to sign".',
    'Động từ "avoid" (tránh) luôn đi kèm V-ing → chọn "using".',
    '"remember + to V" nghĩa là nhớ phải làm một nhiệm vụ chưa làm (nhớ tắt đèn trước khi rời đi) → chọn "to turn off".',
    'Động từ "manage" (xoay xở thành công) đi với "to V" → chọn "to arrive".',
    'Động từ "admit" (thừa nhận) đi kèm V-ing → chọn "breaking".',
    '"forget + V-ing" chỉ việc quên một kỷ niệm đã từng xảy ra trong quá khứ (năm 2019) → chọn "visiting".',
    'Động từ "refuse" (từ chối) luôn đi với "to V" → chọn "to answer".',
    'Sau giới từ "for" (Thank you for ...) luôn dùng danh động từ V-ing → chọn "helping".',
    '"stop + to V" nghĩa là dừng việc đang làm để làm một việc khác (dừng lại để mua nước) → chọn "to buy".'
  ],

  // Base Day 27 (Odd Day 53): Lượng từ (Quantifiers)
  27: [
    '"Luggage" (hành lý) là danh từ không đếm được → hỏi số lượng dùng "How much".',
    '"Minutes" là danh từ đếm được số nhiều, nghĩa tích cực "một vài phút" → dùng "a few".',
    'Câu yêu cầu lịch sự ("Could you give me...") với danh từ không đếm được "information" → dùng "some".',
    '"Traffic" là danh từ không đếm được trong câu phủ định ("isn\'t") → dùng "much".',
    '"French" (ngôn ngữ) không đếm được, mang nghĩa "một chút đủ giao tiếp" → dùng "a little".',
    '"Students" là danh từ đếm được số nhiều → dùng "How many".',
    'Trong câu phủ định ("don\'t have") với danh từ không đếm được "cash" → dùng "any".',
    '"Advice" (lời khuyên) là danh từ không đếm được trong câu khẳng định → dùng "a lot of" (không dùng many/a few).',
    'Trong câu mời lịch sự ("Would you like...") → dùng "some" thay vì "any".',
    '"Tourists" là danh từ đếm được số nhiều → dùng "a few" (chỉ một vài du khách).'
  ],

  // Base Day 28 (Odd Day 55): Giới từ & Câu cảm thán
  28: [
    'Trước ngày tháng cụ thể ("September 2nd, 1945") → luôn dùng giới từ "on".',
    'Cụm giới từ cố định chỉ ban đêm → "at night".',
    'Câu cảm thán với cụm danh từ số ít đếm được ("a wonderful performance") → cấu trúc "What + a/an + adj + N!".',
    'Câu cảm thán nhấn mạnh trạng từ ("fluently") → cấu trúc "How + adj/adv + S + V!".',
    'Câu cảm thán với danh từ không đếm được ("delicious food") → dùng "What" (không có "a/an").',
    'Chỉ số tầng của tòa nhà ("the fifth floor") → dùng giới từ "on".',
    'Trước tên kỳ nghỉ lễ ("Tet", "Christmas") → dùng giới từ "at".',
    'Trước tên các mùa trong năm ("spring", "summer") → dùng giới từ "in".',
    'Phía sau đã có "an intelligent girl" → mở đầu câu cảm thán bằng "What" (tránh lặp "What a an").',
    'Vị trí điểm cụ thể ("the bus stop") và giờ chính xác ("6:45 AM") đều dùng giới từ "at" → "at / at".'
  ],

  // Base Day 29 (Odd Day 57): Cấu trúc Cầu khiến / Sai khiến
  29: [
    'Cấu trúc chủ động "make + O + V(bare)" (khiến ai làm gì) → chọn "cry".',
    'Cấu trúc "let + O + V(bare)" (cho phép ai làm gì) → chọn "play".',
    'Cấu trúc cầu khiến bị động "have + vật + V3/ed" (đi kiểm tra mắt) → chọn "tested".',
    'Cấu trúc cầu khiến chủ động "get + người + to V" (nhờ/thuyết phục ai làm gì) → chọn "to tidy".',
    'Cấu trúc cầu khiến chủ động "have + người + V(bare)" (nhờ kỹ thuật viên lắp đặt) → chọn "install".',
    'Thể bị động của "make": "be made + to V" (bị bắt buộc làm gì) → chọn "to write".',
    'Cấu trúc cầu khiến bị động "get + vật + V3/ed" (đi giặt khô áo khoác) → chọn "dry-cleaned".',
    'Cấu trúc cầu khiến bị động "have + vật + V3/ed" (đem xe đi bảo dưỡng) → chọn "serviced".',
    'Cấu trúc "let + O + V(bare)" → chọn "use".',
    'Cấu trúc cầu khiến chủ động "get + người + to V" → chọn "to deliver".'
  ],

  // Base Day 30 (Odd Day 59): Bài thi Tốt nghiệp Chuẩn B1 (20 câu)
  30: [
    'Dấu hiệu "Look!" chỉ hành động đang diễn ra ngay lúc nói → Hiện tại tiếp diễn (are painting).',
    'Sau "While" diễn tả hành động đang diễn ra trong quá khứ thì sương mù ập tới → Quá khứ tiếp diễn (were walking).',
    'Dấu hiệu "since 2015" + chủ ngữ tập hợp số ít "My family" → Hiện tại hoàn thành (has lived).',
    'Dự đoán dựa trên dấu hiệu nhìn thấy ("dark clouds") → Tương lai gần (is going to rain).',
    'Động từ "adore" (yêu thích) đi kèm V-ing → chọn "folding".',
    'Có "than"; tính từ 2 âm tiết tận cùng "-y" ("busy") đổi thành "busier".',
    'Trước tên nhạc cụ khi chơi nhạc ("play the violin") → bắt buộc dùng mạo từ "the".',
    'Ngoại lệ câu hỏi đuôi: câu bắt đầu bằng "Let\'s ..." luôn có đuôi là "shall we?".',
    'Hai vế mang nghĩa tương phản (đề thi khó nhưng cô ấy vẫn đạt điểm cao nhất) → dùng "Although".',
    'Nghĩa vụ bắt buộc theo pháp luật ("mandatory by law") → dùng "must".',
    'Sau "Unless" (đã có nghĩa phủ định) chia động từ khẳng định ở Hiện tại đơn → "study".',
    'Câu điều kiện loại 2 giả định trái thực tế → chuẩn mực dùng "If I were you".',
    'Dấu hiệu "since last year" + chủ ngữ vật số nhiều "electric buses" → Bị động Hiện tại hoàn thành (have been produced).',
    'Dấu hiệu "the previous year" trong câu hỏi tường thuật → lùi Quá khứ đơn thành Quá khứ hoàn thành (had spent) và không đảo ngữ.',
    'Mốc giờ cụ thể tương lai "At 9 AM tomorrow" → Tương lai tiếp diễn (will be taking).',
    'Cấu trúc "be used to + V-ing" (đã quen lái xe giờ cao điểm) → chọn "driving".',
    '"put off" nghĩa là hoãn lại (hoãn buổi hòa nhạc vì cơn bão).',
    'Động từ "suggest" luôn theo sau bởi V-ing → chọn "collecting".',
    '"Advice" là danh từ không đếm được → dùng "a little" (không dùng a few / many).',
    'Cấu trúc cầu khiến bị động "have + vật + V3/ed" (đi sửa laptop) → chọn "repaired".'
  ]
};

/**
 * Generates a concise, pedagogically informative Vietnamese structure note
 * for any sentenceBuild question across all 180 days.
 */
function buildSentenceBuildExplanation(answer, dayObj) {
  const s = String(answer || '').trim();
  const lower = s.toLowerCase();
  const isQuestion = s.endsWith('?');
  const isExclam = s.endsWith('!');
  const parts = [];

  // Identify grammatical pattern directly from sentence structure
  if (/\b(had|has|have)\s+been\s+\w+(ed|en|t)\b/i.test(s) || /\b(is|are|was|were)\s+(being\s+)?\w+(ed|en|t)\b.*\bby\b/i.test(s) || /\b(will|must|should|can|may|might|could)\s+be\s+\w+(ed|en|t)\b/i.test(s)) {
    parts.push('Cấu trúc bị động: S + be/trợ động từ + V3/ed');
  } else if (/^(never|seldom|rarely|hardly|scarcely|no sooner|not only|only after|only when|little|so |such |had |were |should )\b/i.test(s)) {
    parts.push('Cấu trúc đảo ngữ: Trạng từ/Liên từ nhấn mạnh + Trợ động từ + S + V');
  } else if (/^it\s+(is|was)\s+.+\b(that|who)\b/i.test(s)) {
    parts.push('Câu chẻ nhấn mạnh: It is/was + thành phần nhấn mạnh + that/who + mệnh đề');
  } else if (/\bif\b|\bunless\b/i.test(lower)) {
    parts.push('Câu điều kiện: tách rõ mệnh đề điều kiện (If/Unless) và mệnh đề chính');
  } else if (/^(what|how)\b/i.test(s) && isExclam) {
    parts.push('Câu cảm thán: What (+ a/an) + Adj + N! hoặc How + Adj/Adv + S + V!');
  } else if (/\b(asked|told|said|wondered|wanted to know)\b/i.test(lower) && /\b(that|if|whether|where|what|when|why|how)\b/i.test(lower)) {
    parts.push('Câu tường thuật: S + động từ tường thuật + từ nối + S + V (lùi thì, không đảo ngữ)');
  } else if (isQuestion) {
    if (/,[^,]+(n't|shall|will|do|does|did|is|are|was|were|have|has|can|could|would)\s+\w+\s*\?$/i.test(s)) {
      parts.push('Câu hỏi đuôi: Mệnh đề chính + dấu phẩy + trợ động từ đối ngược + đại từ chủ ngữ?');
    } else if (/^(what|where|when|why|who|whom|whose|which|how)\b/i.test(s)) {
      parts.push('Câu hỏi Wh-: Từ để hỏi + Trợ động từ + S + V chính?');
    } else {
      parts.push('Câu hỏi Yes/No: Trợ động từ + S + V chính + tân ngữ/trạng ngữ?');
    }
  } else if (/\b(although|though|even though|because|since|while|when|whereas|despite|in spite of|however|therefore|moreover|nevertheless)\b/i.test(lower)) {
    parts.push('Câu phức/ghép: chú ý vị trí liên từ nối 2 mệnh đề và dấu câu');
  } else if (/\b(who|whom|which|whose|that|where|when)\b/i.test(lower) && s.split(/\s+/).length >= 7) {
    parts.push('Mệnh đề quan hệ: đặt đại từ/trạng từ quan hệ ngay sau danh từ mà nó bổ nghĩa');
  } else if (/\b(more|less)\s+\w+\s+than\b|\b\w+er\s+than\b|\bthe\s+(most|least)\s+\w+\b|\bthe\s+\w+est\b/i.test(lower)) {
    parts.push('Cấu trúc so sánh: S + V + dạng so sánh hơn/nhất + thành phần so sánh');
  } else if (/\b(used to|get used to|be used to|look forward to)\b/i.test(lower)) {
    parts.push('Chú ý cấu trúc cố định: used to + V(bare) khác với be/get used to + V-ing');
  } else if (/\b(had|have|has|got|get|made|make|let)\b.*\b(to\s+\w+|\w+ed)\b/i.test(lower) && dayObj && dayObj.day >= 57 && dayObj.day <= 58) {
    parts.push('Cấu trúc sai khiến/cầu khiến: S + make/let/have/get + O + V(bare)/to V/V3');
  } else {
    parts.push('Trật tự câu chuẩn: Chủ ngữ (S) + Động từ (V) + Tân ngữ (O) + Trạng ngữ');
  }

  const topic = dayObj && dayObj.title ? String(dayObj.title).replace(/^(Thực hành & Ôn tập|Tổng ôn mở rộng & Chữa đề):\s*/i, '').trim() : '';
  if (topic) {
    return `${parts[0]} · Trọng tâm: ${topic}.`;
  }
  return `${parts[0]}.`;
}

module.exports = {
  MC_EXPLANATIONS_BY_BASE_DAY,
  buildSentenceBuildExplanation
};
