/* topics.js — 대표 주제(성단) 사전과 한국어 키워드 정제
   그래프의 큰 알약 라벨은 "키워드"가 아니라 이 표의 주제만 쓴다.
   키워드는 검색·상세 패널용으로만 남기고, 조사·대명사·어미 조각은 버린다. */

/* 주제 하나 = { label, color, terms } — terms 값은 가중치(클수록 변별력 큼) */
export const TOPICS = [
  { label: '품질감사', color: '#FFB454', terms: { '시정조치': 5, '개선권고': 5, '구두권고': 5, '감사지적': 5, '감사원': 5, '부적합': 4, '감사': 4, '지적사항': 4, '미흡': 2 } },
  { label: '품질검사', color: '#5B9BFF', terms: { '비파괴': 5, 'ndt': 5, '공인검사': 5, '시험성적': 5, '성적서': 4, '입회': 4, 'pmi': 4, '검사': 3, '시험': 3, '판정': 3, '합격': 2, '점검': 2 } },
  { label: '용접', color: '#4FD98B', terms: { '용접봉': 5, '용접': 4, 'wps': 4, 'pqr': 4, '비드': 4, 'saw': 4, 'tig': 4, 'fcaw': 4, '용입': 4, 'welding': 4, '위빙': 4, '아크': 3, '크랙': 2 } },
  { label: '금속·재료', color: '#7FD2C4', terms: { '금속재료': 5, '클래드': 5, '내열강': 5, '탄소강': 4, '열처리': 4, '합금': 4, '모재': 4, '재료': 3, '강재': 3, '조직': 2 } },
  { label: '인증·코드', color: '#A98BFF', terms: { 'asme': 5, 'kepic': 5, 'kom': 4, '인증': 4, 'snc': 4, 'snd': 4, 'iso': 4, '기술기준': 4, '심사': 3, '코드': 2 } },
  { label: '원자력', color: '#F98DA0', terms: { '원자력': 5, 'smr': 5, '1차계통': 5, 'kins': 5, '발전소': 4, '원전': 4, '냉각재': 3 } },
  { label: '품질혁신·리스크', color: '#FFCF6B', terms: { '혁신방안': 5, 'pdca': 5, '리스크': 4, '혁신': 4, '취약': 4, '원가': 4, 'tft': 4, '과제': 3 } },
  { label: '회의', color: '#69C6E8', terms: { '간담회': 5, '회의록': 5, '업무회의': 5, '회의': 4, '미팅': 4, '상견례': 4, '주간': 3 } },
  { label: '교육·강의', color: '#BFE07A', terms: { '교시': 5, '교육': 4, '교안': 4, '강의': 4, '훈련': 4, '오프닝': 4, '워크샵': 4, '특강': 4, '교재': 4 } },
  { label: '문서·보고서', color: '#C9A6FF', terms: { '프로토콜': 5, '체크리스트': 5, '보고서': 4, '양식': 4, '절차서': 4, '매뉴얼': 4, '산출서': 3, '작성': 2, '문서': 2 } },
  { label: '현장·프로젝트', color: '#FFA46E', terms: { '품질진단': 5, '메가프로젝트': 5, '현장진단': 5, '수주': 5, '출장': 4, '현장': 3, '프로젝트': 3, '해외': 3, '공구': 3 } },
  { label: '자격·커리어', color: '#FFD166', terms: { '기술사': 5, '자격증': 5, '자격': 4, '고과': 4, '연봉': 4, '승진': 4, '선임': 3, '경력': 3 } },
  { label: '조직·인사', color: '#8E9BFF', terms: { '조직': 4, '그룹장': 4, '발령': 4, '팀장': 3, '사장님': 3, '부서': 3, '본부': 3, '인사': 2 } },
  { label: '블로그·콘텐츠', color: '#FF7FA8', terms: { '블로그': 5, '웹툰': 5, '이모티콘': 5, '숏폼': 5, '유튜브': 5, '썸네일': 5, '포스팅': 5, '발행': 4, '콘텐츠': 4, '스토리': 3 } },
  { label: '앱·개발', color: '#66D3A6', terms: { 'icaps': 5, '웹앱': 5, '깃허브': 5, 'pwa': 5, '플랫폼': 4, '앱': 3, '개발': 3, '시스템': 2, '데이터': 2 } },
  { label: 'AI·자동화', color: '#9CC2FF', terms: { '인공지능': 5, '챗gpt': 5, '제미나이': 5, '프롬프트': 5, '초거대': 5, 'gemini': 5, '자동화': 4, '클로드': 4 } },
  { label: '설계·시공', color: '#87CFB8', terms: { '토션': 4, '비틀림': 4, '배관': 4, '철골': 4, '토목': 4, '철근': 4, '가시설': 4, '도면': 4, '설계': 3, '콘크리트': 3, '시공': 3, '구조': 2 } },
  { label: '자재·계약', color: '#D9A0F5', terms: { '자재': 4, '구매': 4, '납품': 4, '검수': 4, '계약': 4, '견적': 4, '협력사': 4, '물량': 3, '업체': 2 } },
  { label: '안전·환경', color: '#93A9C2', terms: { '산업재해': 5, '안전': 4, '보건': 4, '재해': 4, '환경': 3, '위험': 3, '오염': 3 } },
  { label: '가족·생활', color: '#FFAD99', terms: { '리아': 4, '명화': 4, '김서진': 4, '어린이집': 4, '독감': 4, '엄마': 3, '아빠': 3, '서진': 3, '가족': 3, '아내': 3, '아이들': 3, '여행': 3, '숙소': 3, '주말': 2, '병원': 2, '학교': 2 } }
];

export const FALLBACK_TOPIC = { label: '기타·기록', color: '#6E7681' };

const BY_LABEL = new Map(TOPICS.map(t => [t.label, t]));

export const topicColor = label =>
  (BY_LABEL.get(label) || (label === FALLBACK_TOPIC.label ? FALLBACK_TOPIC : null) || FALLBACK_TOPIC).color;

export const topicOrder = label => {
  const i = TOPICS.findIndex(t => t.label === label);
  return i < 0 ? TOPICS.length : i;
};

/* '감사합니다' 같은 인사말이 감사(품질감사)로 잡히지 않게 빼고 센다 */
function occurrences(t, term) {
  let n = t.split(term).length - 1;
  if (n <= 0) return 0;
  if (term === '감사') n -= (t.split('감사합니다').length - 1) + (t.split('감사해').length - 1) + (t.split('감사드').length - 1);
  if (term === '인사') n -= (t.split('인사말').length - 1);
  return Math.max(0, n);
}

/* text → [{ label, score }] 점수 높은 순 */
export function topicsOf(text) {
  const t = String(text || '').toLowerCase();
  if (!t) return [];
  const out = [];
  for (const topic of TOPICS) {
    let score = 0;
    for (const term in topic.terms) {
      const n = occurrences(t, term);
      if (n) score += topic.terms[term] * Math.min(n, 3);
    }
    if (score > 0) out.push({ label: topic.label, score });
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

/* ── 키워드 정제 ── */
const STOP = new Set(('이거 그거 저거 이것 그것 저것 이건 그건 저건 여기 거기 저기 이게 그게 저게 이제 그리고 그래서 그런데 그러나 하지만 근데 그럼 그러면 그냥 그래 그러니까 그러다 근데요 아닌데 아니 아니요 네 예 응 음 어 저기요 뭔가 뭐 뭐가 뭐야 무슨 왜 어떻게 언제 어디 누가 우리 저희 너희 너 네 제가 내가 나는 너는 우리가 저희가 우리는 내 거 내가요 이번 다음 지난 요즘 오늘 내일 어제 지금 아직 벌써 다시 또 좀 조금 많이 너무 정말 진짜 완전 아주 매우 잘 못 안 등 및 몇 이런 저런 그런 어떤 다른 같은 모든 각 이나 또는 그리고요 그러니까요 있습니다 있습니다 습니다 입니다 입니까 했습니다 됩니다 합니다 하겠습니다 있습니다요 없습니다 같은데 그런데요 하여튼 어쨌든 사실 물론 역시 당연히 특히 그러게 그래가지고 해가지고 그렇게 이렇게 저렇게 어떻게요 뭐지 뭐임 것 것들 거 거야 거예요 거죠 거고 거다 건데 부분 경우 정도 때 때문 위해 통해 관련 대한 대해 대해서 대하여 관해서 이라고 라고 라는 이라는 하고 해서 하면 하니까 하지만요 되고 되는 된다 된 되면 되니까 있는 있고 있는데 없고 없는 없어 없으면 있어 있으면 있잖아 있잖아요 있죠 있지 있었 있던 있다 한다 한다는 한데 했다 하고요 하고서 해서요 했어 했고 했는데 했더니 보니까 보면 봐서 보자 봐야 알겠 알겠습니다 같아 같아요 같습니다 같으면 같다 이다 입니다 아니다 맞다 맞습니다 그렇다 그렇지 그렇죠 그런 거지 그지 그죠 맞죠 그쵸 자 그럼요 얘기 이야기 말씀 생각 사람 사람들 거기서 여기서 거기에 여기에 이거는 그거는 저거는 이거를 그거를 저거를 이거에 그거에 것도 걸 거를 거에 걸로 거랑 거나 그런 거지요 그런가 그런가요 이거지 저거지 뭐야 뭡니까 어때 어때요 그렇네 그러네 그렇구나 아무튼 차라리 오히려 결국 결국에 실제 실제로 기본 기본적으로 대충 대강 그때 그때는 아까 아까는 이따 나중 나중에 먼저 우선 일단 일단은 일단은요 마저 막 좀더 조금더 한번 한번은 두번 세번 첫번째 두번째 세번째 번째 이쪽 저쪽 그쪽 요쪽 쪽 이거랑 그거랑 이라는건 그런건 이런건 저런건 그렇게요 어디서 어디에 어디를 여기다 거기다 저기다 이거다 그거다').split(/\s+/).filter(Boolean));

/* 어미·서술형 꼬리 — 이걸로 끝나면 명사가 아니라고 보고 버린다 */
const ENDINGS = ['습니다', '합니다', '됩니다', '입니다', '하세요', '하세', '세요', '시다', '십시오', '으십시오', '니까', '으니까', '면서', '으면서', '려고', '으려고', '지만', '는데', '은데', '는데요', '어서', '아서', '어요', '아요', '지요', '나요', '네요', '군요', '잖아', '거든', '더라', '했다', '한다', '는다', '된다', '하자', '해요', '했어', '했고', '되고', '되면', '하면', '보면', '보니', '봐서', '같아', '같은', '같다', '다고', '하다', '되다', '이다', '아니다', '맞다', '그렇다', '싶다', '주세요', '주세', '줘요', '줘', '하면서', '하니까', '해서는', '하지만', '그러면', '그래서', '그러나', '따라', '위해', '통해', '관해', '대한', '위한', '통한', '관한', '의한', '의해', '라고', '이라', '라는', '으니', '도록', '으므로', '므로', '자고', '자면', '냐고', '으라고', '았다', '었다', '였다', '겠다', '겠습니다', '려면', '다면', '습니까', '십니까', '냐', '니', '며', '면', '고', '지', '는', '은', '을', '를', '야', '어', '아', '해', '게', '걸', '거', '데', '채', '듯', '쯤', '뿐', '다', '요', '까', '네'];

/* 조사 — 단어 끝에 붙은 것만 떼어 낸다(두 글자 단어는 건드리지 않음) */
const SUFFIX = ['에서부터', '으로부터', '으로서', '으로써', '에서는', '에게서', '이라고는', '이라고', '라고는', '이라는', '에서', '으로', '에게', '까지', '부터', '보다', '처럼', '하고', '한테', '이나', '거나', '들이', '들을', '들의', '들은', '에는', '에도', '에만', '에서도', '으로는', '로서', '로써', '같이', '마다', '조차', '밖에', '대로', '만큼', '이랑', '랑', '이란', '란', '에서의', '으로의', '까지의', '부터의', '와의', '과의', '으로도', '으로만', '에서만', '에게는', '에게도', '까지는', '부터는', '도', '만', '을', '를', '은', '는', '이', '가', '의', '에', '와', '과', '로'];

/* 한국어 단어에서 조사·어미를 떼고, 남은 것이 명사처럼 보일 때만 남긴다 */
function cleanKo(raw) {
  let w = raw;
  for (const s of SUFFIX) {
    if (w.length > s.length + 1 && w.endsWith(s)) { w = w.slice(0, -s.length); break; }
  }
  if (w.length < 2) return '';
  if (STOP.has(w)) return '';
  for (const e of ENDINGS) {
    if (w.length > e.length + 1 && w.endsWith(e)) return '';
  }
  return w;
}

const ABBR_OK = /^(ASME|WPS|PQR|WPQ|NDT|PMI|ISO|SAW|TIG|FCAW|GTAW|SMAW|KEPIC|KINS|ICAPS|SMR|GTX|MOU|POC|TFT|PDCA|CMTR|BIM|RND|PWA|AI|NDE|VT|PT|MT|UT|RT|QC|QA|PQ|BM|IT|VR|AR|SDK|API|PDF|PPT|URL|ERP|PMIS|CMS|SNS|KPI|ESG|MES|PLM|CAD|BIM)$/i;

export function extractKeywords(text, limit = 7) {
  if (!text) return [];
  const s = String(text);
  const tags = [...s.matchAll(/#([가-힣A-Za-z0-9_]{2,20})/g)].map(m => m[1]);
  const clean = s.replace(/#[가-힣A-Za-z0-9_]+/g, ' ');
  const counts = new Map();
  for (const raw of clean.split(/[^0-9A-Za-z가-힣]+/)) {
    let w = raw.trim();
    if (w.length < 2) continue;
    if (/^\d+$/.test(w)) continue;
    if (/^[A-Za-z]+$/.test(w)) {
      if (w.length < 3) continue;
      const up = w.toUpperCase();
      if (!ABBR_OK.test(up) && !/^[A-Z]{2,5}$/.test(up)) continue;
      w = up;
    } else if (/[가-힣]/.test(w)) {
      w = cleanKo(w);
      if (!w) continue;
    } else continue;
    if (STOP.has(w)) continue;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  const ranked = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .map(([w]) => w);
  return [...new Set([...tags, ...ranked])].slice(0, limit);
}

/* 아이템 하나의 대표 주제(최대 n개)와 검색용 키워드 */
export function tagItem(raw, text) {
  const topics = topicsOf(text).slice(0, 3);
  const keywordSeeds = Array.isArray(raw.keywords) ? raw.keywords.map(k => String(k).replace(/^#/, '').trim()).filter(Boolean) : [];
  const keywords = [];
  for (const k of keywordSeeds) {
    if (STOP.has(k) || k.length < 2) continue;
    if (topics.some(t => t.label === k)) continue;
    keywords.push(k);
  }
  for (const k of extractKeywords(text, 12)) {
    if (keywords.length >= 8) break;
    if (keywords.includes(k)) continue;
    if (topics.some(t => t.label === k)) continue;
    keywords.push(k);
  }
  return { topics: topics.map(t => t.label), scores: topics, keywords: keywords.slice(0, 8) };
}
