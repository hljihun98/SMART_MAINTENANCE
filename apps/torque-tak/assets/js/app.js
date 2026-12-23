/* ══════════════════════════════════════════════════════════
   Torque Tak! — app.js 구조 안내
   ══════════════════════════════════════════════════════════
   빌드 없이 index.html이 그대로 읽는 단일 스크립트다. 위에서 아래로 다음 순서로 놓여 있다.

     1. 제원표        나사 제원(피치·머리·좌면) → 볼트 강도구분 → 머리 형상 → 모재
                      → 나사 고정제 → 마찰 조건(K/μ) → 와셔 → 모델 상수·판정 경계
     2. compute()     입력 객체 하나 → 계산값 + 검토 항목 + 종합 판정. DOM을 건드리지 않는 순수 함수
     3. parse()       사양 문자열("M8x1.25 저두 25") → {d, pitch, len, head}
     4. 사내 시험     실측 파단 토크 표(MEAS)와 앱 예측값(MEAS_PRED, 최초 1회 계산)
     5. 상태·저장     앱 상태 S, localStorage 저장·복원
     6. 렌더          render() — S → parse → compute → R → 화면. 검토 목록·분해 토크 카드 포함
     7. 화면 부품     퀵칩·세그먼트, 단면도(SVG), 슬라이더 2개, 계산 근거, 실측 대조, 바텀시트
     8. 이벤트·시작   입력칸·버튼 핸들러, 리사이즈·저장 훅, init()

   데이터 흐름
     사용자 입력(입력칸·슬라이더·시트) → 상태 S 갱신 → render()
       → parse(S.spec) = P → (볼트 길이 우선 물림 유도: S.Le·S.grip) → compute(...) = R
       → R을 읽어 숫자·검토 항목·단면도·계산 근거를 쓴다 → 디바운스 저장(queueSave)

   단위 약속 (식 안에서 따로 적지 않으면 이것을 따른다)
     길이 mm · 힘 N · 응력·강도·면압 MPa(= N/mm²) · 토크는 계산 중 N·mm, 화면·R에서는 N·m(÷1000)
     비율(이용률·여유·이완 손실)은 0~1 소수로 들고 다니다가 표시할 때 %로 바꾼다.

   계산의 뼈대는 VDI 2230 Teil 1(체결토크식·FMzul·나사산 전단·컴플라이언스)이고, 규격이 없는
   보정값(나사산 변형 0.65, 저두 0.50, 뽑힘 안전율 등)은 자체값으로 표시해 둔다 — 계산 근거
   패널(writeBasis)이 단계마다 근거 등급을 밝힌다.
   ══════════════════════════════════════════════════════════ */
"use strict";
const PI=Math.PI;

/* ══════════════════════════════════════════════════════════
   나사 제원
   ══════════════════════════════════════════════════════════ */
/* ISO 261 보통 나사 피치. 지원 호칭경은 이 표의 키가 전부다 — 머리·와셔·너트 표가
   모두 이 호칭경으로만 채워져 있어서, 표에 없는 호칭경(M3.5·M7 등)을 받으면 피치·머리
   지름을 전부 추정값으로 계산하게 된다. 그래서 parse()가 오류로 막는다. */
const PITCH={1.6:.35,2:.4,2.5:.45,3:.5,4:.7,5:.8,6:1,8:1.25,10:1.5,12:1.75,14:2,16:2,18:2.5,20:2.5,22:2.5,24:3};
/* ISO 261 표 1 세목 피치 — 이 표에 없는 피치는 받지 않는다. 피치 하한·상한만 보면
   "M5×12"(길이 표기)가 오류로, "M20×10"은 피치 10으로 조용히 통과했다. */
const FINE={1.6:[.2],2:[.25],2.5:[.35],3:[.35],4:[.5],5:[.5],6:[.75],8:[1,.75],10:[1.25,1,.75],
            12:[1.5,1.25,1],14:[1.5,1.25,1],16:[1.5,1],18:[2,1.5,1],20:[2,1.5,1],22:[2,1.5,1],24:[2,1.5,1]};
/* 퀵칩으로 바로 고를 수 있는 호칭경 — 현장에서 자주 쓰는 M3~M12만. 나머지는 사양 입력칸으로 */
const SIZES=[3,4,5,6,8,10,12];
/* ISO 4762 육각홀붙이 머리 지름 dk max (mm) — 지원 범위(M1.6~M24) 전체를 채운다.
   단면도 축척과 dw 표가 없는 자리의 기준으로만 쓴다. 좌면 면적과 마찰 지름은 아래 dw다. */
const DHEAD={1.6:3,2:3.8,2.5:4.5,3:5.5,4:7,5:8.5,6:10,8:13,10:16,12:18,14:21,16:24,18:27,20:30,22:33,24:36};
/* ISO 4762 좌면 지름 dw min (mm) — VDI 2230이 좌면 면적(A_p)과 마찰 지름(D_Km)에 쓰는 값.
   dk를 그대로 쓰면 M10에서 좌면 면적이 18% 넓게 잡혀 면압이 15% 낮게(낙관) 나왔다
   (M10 12.9 · 75% · S45C: 633 MPa "주의" → dw 기준 749 MPa "NG"). dw/dk = 0.92~0.96. */
const DW_4762={1.6:2.72,2:3.48,2.5:4.18,3:5.07,4:6.53,5:8.03,6:9.38,8:12.33,10:15.33,12:17.23,
               14:20.17,16:23.17,18:25.87,20:28.87,22:31.81,24:34.81};
/* ISO 7380-1 버튼머리 지름 dk (mm) — 상수 1.90d는 M3~M5에서만 맞는다.
   M6부터 1.75d로 꺾인다. 규격 수록 범위(M3~M16) 밖은 그 구간의 배수로 외삽한다. */
const BTN_DK={3:5.7,4:7.6,5:9.5,6:10.5,8:14,10:17.5,12:21,16:28};
/* 버튼머리 지름 dk [mm] — 표값 우선, 없으면 구간 배수(M6 미만 1.90d, 이상 1.75d) */
const btnHead=d=>BTN_DK[d]||(d<6?1.90*d:1.75*d);
/* 버튼머리 좌면 지름 dw — ISO 7380-1 dw min 원표를 대조하지 못해 ISO 4762의 dw/dk 비
   (M3 0.92 ~ M12 0.96, 평균 약 0.94)로 근사한다. 원표 대조가 필요한 자리다. */
const DW_DK_BTN=0.94;
/* ISO 10642 접시머리 높이 k (mm) — 접시는 호칭 길이가 머리를 포함한 전장이라
   머리 밑 유효 길이를 구하려면 이 값을 빼야 한다. M3~M12는 정확히 0.62d. */
const CSK_K={3:1.86,4:2.48,5:3.1,6:3.72,8:4.96,10:6.2,12:7.44,14:8.4,16:8.8,20:10.16};
/* 접시머리 높이 k [mm] — 표에 없는 호칭경은 가장 가까운 호칭경의 k/d 비로 비례 환산 */
function cskHead(d){
  if(CSK_K[d])return CSK_K[d];
  const k=Object.keys(CSK_K).map(Number).sort((a,b)=>Math.abs(a-d)-Math.abs(b-d))[0];
  return CSK_K[k]*d/k;
}

/* ══════════════════════════════════════════════════════════
   볼트 강도구분  su/sy [MPa]
   ══════════════════════════════════════════════════════════ */
/* 전 등급 ISO 898-1 / ISO 3506-1의 최소값(Rm,min · Rp0.2,min)으로 통일한다 — VDI 2230이
   FMzul에 쓰는 값이 Rp0.2,min이다. 예전에는 8.8만 최소값이고 10.9(1000/900)·12.9(1200/1080)는
   공칭값이라 기준이 섞여 있었다. 최소값으로 바꾸면 10.9 축력·토크가 +4.4%, 12.9가 +1.9% 오른다.
   화면에서 고를 수 없는 등급(4.8·A2-50)은 두지 않는다 — 저장값 복원으로만 들어와
   세그먼트에 아무것도 선택되지 않은 채 계산되던 경로였다. */
const CLS={
  "12.9":{su:1220,sy:1100,label:"12.9",desc:"합금강 고강도"},
  "10.9":{su:1040,sy:940, label:"10.9",desc:"합금강"},
  "8.8" :{su:800, sy:640, label:"8.8", desc:"중탄소강"},
  "A2-70":{su:700,sy:450, label:"A2-70",desc:"SUS304 냉간압조"}
};
/* 강도구분 세그먼트 버튼 순서 — 저장값 복원도 이 목록에 있는 등급만 받는다 */
const CLS_SEG=["12.9","10.9","8.8","A2-70"];
/* ISO 898-1은 8.8을 호칭경으로 나눈다 — d>16에서 830/660 MPa로 올라간다. */
/* 입력: 등급 이름, 호칭경 d [mm] / 출력: {su, sy [MPa], label, desc} — 8.8 대경이면 big:true를 붙인 복사본 */
function clsOf(cls,d){
  const C=CLS[cls];
  return (cls==="8.8"&&d>16) ? Object.assign({},C,{su:830,sy:660,big:true}) : C;
}

/* ══════════════════════════════════════════════════════════
   머리 형상
   fp   : 권장 축력(=토크) 제한계수 — 조일 수 있는 목표 축력을 깎는다
   fu   : 머리 내력 계수 — 파단 하중을 깎는다 (나사부 대비 머리 쪽 한계)
   rl   : 내력 감소 머리(reduced loadability) — 머리가 나사부보다 먼저 진다
   dhr  : 머리 좌면 지름 배수 (d 대비) — 규격 dw 표가 없는 머리에만. null = 표를 쓰거나 원추 좌면
   dkr  : 하중 도입 원 지름 배수 — 면압은 못 구해도 부재 강성에는 필요하다
   semsW: 와셔 일체형 — 와셔 외경 배수. 머리는 이 와셔 위에서 미끄러지므로 마찰 지름은
          머리 좌면, 판재 면압은 와셔로 퍼진 지름이다 (별도 와셔를 끼운 경우와 같은 모델)

   fp와 fu를 나눈 이유 — 두 한계가 서로 다른 데서 온다.
   · fu 0.80 : ISO 10642 / ISO 14581 / JIS B 1194가 규정하는 머리 내력.
     "The loadability in the head is assumed to be 80% of that in the thread for
     all sizes and all property classes" (ISO 10642:2026 NOTE 2). 전 등급 공통이고
     등급 상한이 아니다 — 세 규격 모두 12.9를 포함한다.
   · fp 0.52 : 실제로 조일 수 있는 축력은 육각홀이 먼저 제한한다. 제조사 공표값 —
     Unbrako 접시·버튼 목표 응력 420 MPa vs 표준 800 MPa = 0.525,
     Bossard 감액 토크 ≈0.45, Hobson ≈0.63. 규격이 아니라 제조사 근거다.
   · 저두 fp=fu 0.50 : DIN 6912는 위 규격군에 없고 제조사 공표 감액값도 없어 자체값이다.
     사내 M10 저두 파단 시험 1점(실측 79.98 N·m)이 기존 0.60을 낙관이라고 말한다 — 0.60이면
     예상 파단이 +23%로 넘치고, 권장 토크와 실측 파단 사이 마진이 1.29배까지 좁아진다
     (다른 머리 형상은 1.6~2.6배). 0.50이면 예상 파단이 실측과 +4%로 맞고 마진도 1.58배가 된다
     (강도구분을 ISO 898-1 최소값 12.9 = 1220 MPa로 바꾸기 전에는 +2%였다).
     사내 시트가 함축하는 값은 M8 0.57 / M10 0.42로 갈리는데 M10만 파단 시험에서 나온 값이다.
     그래도 0.42까지 내리지 않았다 — 한 점에 맞추면 과적합이다. 시험이 늘면 다시 잡을 자리다.
   ══════════════════════════════════════════════════════════ */
const HEAD={
  std :{label:"소켓헤드", full:"소켓헤드 (육각홀붙이 ISO 4762 · 표준)",   fp:1.00, fu:1.00, dhr:null, iso:true,  note:"제한 없음"},
  /* dkr 2.24 = ISO 10642 이론 머리 지름 dk (M3 6.72 · M5 11.2 · M8 17.92 = 2.24d) */
  cs  :{label:"접시 CS", full:"접시 CS (ISO 10642)",         fp:0.52, fu:0.80, dhr:null, dkr:2.24, cone:true, rl:true,
        note:"내력 감소 머리 — 머리 내력 80%(규격) · 조임 축력 52%(제조사)"},
  low :{label:"저두",    full:"저두 (Low head, DIN 6912)",   fp:0.50, fu:0.50, dhr:1.50, socket:true,
        note:"육각홀 뭉개짐이 실제 파괴 · 계수 50%는 사내 파단 1점 기준 자체값"},
  btn :{label:"버튼",    full:"버튼 (ISO 7380)",             fp:0.52, fu:0.80, dhr:null, iso7380:true, rl:true,
        note:"내력 감소 머리 — 접시와 같은 감액 (제조사 공표 기준)"},
  /* sup은 "이 강도(σu)를 넘는 등급은 시장에서 찾기 어렵다"는 뜻이다. 등급 이름을 한 줄로
     세워 비교하면 안 된다 — A2-70(σu 700)은 8.8(σu 800)보다 약한데도 이름 순서로는 위에 온다.
     그래서 σu로 비교한다. 그래야 note가 말하는 A2-70이 경고 없이 통과한다. */
  /* SEMS 머리는 ISO 4762 육각홀붙이로 가정한다(dw 표). 십자 냄비머리(ISO 7045)는 dk가 약 10%
     커서 토크가 몇 % 낮게 나온다 — 머리 종류가 다르면 그만큼 보정해서 읽어야 한다. */
  sems:{label:"SEMS",   full:"SEMS (와셔 일체)",            fp:1.00, fu:1.00, dhr:null, iso:true, semsW:2.10, sup:"8.8",
        note:"통상 4.8~8.8 또는 A2-70급으로 공급"}
};

/* ══════════════════════════════════════════════════════════
   모재
   su : 인장강도 [MPa] — 규격 최소값. 대표값(typical)을 쓰면 나사산 뽑힘 내력이 그만큼
        낙관적으로 나온다 (A6061-T6 대표 310 vs JIS H 4040 최소 265: 뽑힘 +17%)
   pG : 한계 면압 [MPa] — VDI 2230 계열 문헌값
   shear : 전단강도 보정 — τu = 0.6 × shear × su (기본 shear 1 → 0.6·su)
   thin  : 박판 여부 (모델 적용 범위 밖 경고)
   ══════════════════════════════════════════════════════════ */
/* act: 혐기성 고정제 경화 활성도  1=활성(철계) 0.5=비활성(프라이머 필요) 0=금속 아님
   E  : 종탄성계수 [MPa] — 컴플라이언스(이완 손실·하중계수) 계산용 대표값 */
const MAT={
  S45C  :{su:570,pG:700,act:1,  E:205000,label:"S45C",    desc:"기계구조용 탄소강"},
  SCM440:{su:980,pG:900,act:1,  E:205000,label:"SCM440",  desc:"크롬몰리브덴강"},
  SS400 :{su:400,pG:490,act:1,  E:205000,label:"SS400",   desc:"일반 구조용 압연강"},
  SPCC  :{su:270,pG:260,act:1,  E:205000,label:"SPCC",    desc:"냉간압연 강판",thin:true},
  SUS304:{su:520,pG:630,act:.5, E:193000,label:"SUS304",  desc:"스테인리스"},
  /* A6061-T6 265 = JIS H 4040 압출봉 T6 최소. A5052 215 = JIS H 4000 H32 최소(H34면 235).
     ADC12 228은 JIS H 5302 참고값이다 — 다이캐스팅은 규격이 보증 최소값을 두지 않는다. */
  A6061 :{su:265,pG:300,act:.5, E:69000, label:"A6061-T6",desc:"알루미늄 압출",alu:true},
  A5052 :{su:215,pG:210,act:.5, E:70000, label:"A5052-H32",desc:"알루미늄 판",alu:true},
  ADC12 :{su:228,pG:200,act:.5, E:71000, label:"ADC12",   desc:"알루미늄 다이캐스팅 (참고값)",alu:true},
  FC250 :{su:250,pG:700,act:1,  E:100000,label:"FC250",   desc:"회주철",shear:1.1},
  /* poly: 수지. 나사산 전단은 정적 강도가 아니라 크리프가 지배하므로 이 모델이 성립하지 않는다 */
  POM   :{su:65, pG:60, act:0,  E:2800,  label:"POM",     desc:"엔지니어링 플라스틱",poly:true}
};
/* 한계 면압 pG를 VDI 2230 수록 재질과 직접 대응시킬 수 있는 것만 표준 근거로 표기한다.
   나머지(스테인리스·강판·알루미늄·수지)는 문헌 외삽이라 원표 대조가 필요하다. */
const PG_VDI=new Set(["S45C","SCM440","SS400","FC250"]);

/* ══════════════════════════════════════════════════════════
   나사 고정제 (혐기성 threadlocker)
   bk/pv : M10 강재 볼트·너트, 24h @22°C, ISO 10964 [N·m]
   출처  : Henkel 공식 TDS 및 제품 스펙 (src 필드에 표기)
   243 = TDS 2025-04 (예전 값 26/24는 구판) · 290 = TDS 2022-02 (예전 값 20/10은 틀린 값)
   ══════════════════════════════════════════════════════════ */
const LOCK={
  none:{label:"없음",  full:"나사 고정제 없음", bk:0, pv:0, desc:"고정제를 쓰지 않습니다"},
  L222:{label:"222",  full:"LOCTITE 222 (보라·저강도)", bk:6,  pv:4,  dmin:2, dmax:6,  tmax:150, red:false,
        src:"TDS", desc:"M2~M6 · 표준 공구로 분해 · 소경 볼트 전용"},
  L242:{label:"242",  full:"LOCTITE 242 (파랑·중강도)", bk:12, pv:5,  dmin:6, dmax:20, tmax:150, red:false,
        src:"공표값", desc:"M6~M20 · 범용 중강도"},
  L243:{label:"243",  full:"LOCTITE 243 (파랑·중강도·내유)", bk:22, pv:9, dmin:6, dmax:20, tmax:150, red:false,
        src:"TDS", desc:"M6~M20 · 유분 오염 허용 · 가장 널리 쓰임"},
  L271:{label:"271",  full:"LOCTITE 271 (빨강·고강도)", bk:26, pv:33, dmin:8, dmax:25, tmax:150, red:true,
        src:"제품 스펙", desc:"M8~M25 · 분해에 250°C 가열 필요"},
  L272:{label:"272",  full:"LOCTITE 272 (주황·고강도·내열)", bk:22, pv:24, dmin:8, dmax:36, tmax:200, red:true,
        src:"제품 스펙", desc:"200°C까지 · 분해에 가열 필요"},
  L290:{label:"290",  full:"LOCTITE 290 (초록·침투형)", bk:10, pv:29, dmin:3, dmax:20, tmax:150, red:false,
        src:"TDS", wick:true, desc:"조립 후 모세관 침투 도포 · 분해에 250°C 가열이 필요할 수 있음"}
};

/* 호칭경 보정 — LOCTITE 243 TDS(2025-04) 실측 3점 (M6:9 / M10:22 / M16:50 N·m) 기반 로그-로그 보간.
   M6·M16 값을 공개한 제품이 243뿐이라 다른 등급에도 같은 배율을 쓴다. */
const LOCK_PTS=[[6,9/22],[10,1],[16,50/22]];
/* 입력: 호칭경 d [mm] / 출력: M10 대비 고정제 토크 배율(무차원). M10에서 1, M6 ≈ 0.41, M16 ≈ 2.27 */
function lockSizeF(d){
  const P=LOCK_PTS, sl=(i,j)=>Math.log(P[j][1]/P[i][1])/Math.log(P[j][0]/P[i][0]);
  /* M6 미만은 실측 구간 밖 — M6~M10 구간의 지수(약 1.75)로 외삽하되, TDS가 바뀌어 지수가
     커져도 과소평가하지 않게 물리 한계(면적×반경 ∝ d³)의 3을 넘지 않게 한다. */
  if(d<P[0][0]) return P[0][1]*Math.pow(d/P[0][0],Math.min(3,sl(0,1)));
  if(d>=P[2][0]) return P[2][1]*Math.pow(d/P[2][0],sl(1,2));
  const i=d<P[1][0]?0:1;
  return P[i][1]*Math.pow(d/P[i][0],sl(i,i+1));
}
/* ISO 4032 표준 너트 높이 — TDS 시험의 기준 물림 길이 */
const NUT_H={1.6:1.3,2:1.6,2.5:2,3:2.4,4:3.2,5:4.7,6:5.2,8:6.8,10:8.4,12:10.8,14:12.8,16:14.8,18:15.8,20:18,22:19.4,24:21.5};
/* 표준 너트 높이 m [mm] — 표에 없으면 가장 가까운 호칭경의 m/d 비로 환산. 고정제 토크의 물림 보정 기준 */
function nutH(d){
  if(NUT_H[d])return NUT_H[d];
  const k=Object.keys(NUT_H).map(Number).sort((a,b)=>Math.abs(a-d)-Math.abs(b-d))[0];
  return NUT_H[k]*d/k;
}

/* ══════════════════════════════════════════════════════════
   마찰 조건 — VDI 2230 Part 1 표 A5 마찰계수 등급

   예전에는 나사부·좌면·피치를 하나로 뭉친 관행 계수 K를 조건마다 상수로 박아 뒀다.
   문제는 K 숫자와 마찰계수 μ 숫자가 같지 않다는 것이다 — 피치 성분 0.16P가 K 안에
   이미 들어 있어서, K 0.20은 μ 0.20이 아니라 <b>μ 0.145</b>다. VDI 기준으로 그건
   가볍게 윤활된 B등급 표면이고, 탈지 후 건식으로 조립하는 가공면은 C등급(0.14~0.24)이다.
   그래서 건식 조건만 μ 0.18로 올라가고(등가 K 0.24, 토크 +21%) 나머지 다섯 조건은
   기존 K와 ±4% 안에서 그대로다 — 윤활 조건들은 애초에 맞게 잡혀 있었다.

   mu   : 나사부·좌면 마찰계수. 둘을 구분할 근거가 없어 μG = μK로 둔다
   cls  : VDI 2230 표 A5 마찰등급
   band : 그 등급의 μ 범위 — 토크가 어느 폭으로 흔들리는지 보여주는 데 쓴다
   ══════════════════════════════════════════════════════════ */
const KF={
  dry :{mu:.18,  cls:"C", band:[.14,.24], label:"건식 가공면",    desc:"μ 0.18 · VDI C등급 · 탈지 후 무윤활 조립 · 기본"},
  zinc:{mu:.125, cls:"B", band:[.08,.16], label:"아연 도금",       desc:"μ 0.125 · VDI B등급"},
  oil :{mu:.10,  cls:"B", band:[.08,.16], label:"오일·방청유",     desc:"μ 0.10 · VDI B등급 · 잔류 유분 포함"},
  moly:{mu:.08,  cls:"A", band:[.04,.10], label:"이황화몰리브덴",   desc:"μ 0.08 · VDI A등급"},
  lock:{mu:.14,  cls:"B", band:[.08,.16], label:"나사 고정제",     desc:"μ 0.14 · VDI B등급 · 습윤 상태가 윤활로 작용"},
  sus :{mu:.22,  cls:"C", band:[.14,.24], label:"스테인리스 건식",  desc:"μ 0.22 · VDI C등급 상단 · 소착 주의"}
};
/* VDI 2230 체결토크식을 K로 되돌린 값.
     M = F·[0.16·P + 0.58·d₂·μG + (D_Km/2)·μK]  →  K = M/(F·d)
   d₂는 유효경, D_Km은 좌면 유효 마찰경 = (미끄럼 계면 외경 + 내경)/2.
   미끄럼은 마찰 모멘트가 작은 계면에서 일어난다 — 와셔를 끼우면 머리가 와셔 위에서 돈다.
   그래서 D_Km은 와셔 유무와 무관하게 머리 좌면 지름 dw에서 오고, 와셔는 내경만 바꾼다.
   와셔 외경은 판재 면압(하중 확산 지름)에만 들어간다. 예전에는 와셔 외경을 D_Km에 넣어
   M10 8.8 건식 80%에서 대형 와셔를 고르면 토크가 71 → 90 N·m(+26%)로 올라갔고, 그 토크를
   실제로 걸면 머리-와셔 계면에서 축력이 26% 더 들어가 순수 인장만으로 항복(101%)했다.
   K가 호칭경·머리 형상에 따라 달라지는 게 물리적으로 맞다 — 상수 하나로 두면
   좌면이 넓은 머리와 좁은 머리가 같은 토크를 받게 된다.
   접시머리도 이 식으로 계산했을 때 표준머리 대비 0.58배가 나와 Bossard 감액표(≈0.56)와
   맞는다 — 원추 보정을 따로 넣지 않는 편이 제조사 공표값에 가깝다. */
const HOLE_R = 1.1;                     // 구멍 지름 배수 — 좌면 면압 계산과 같은 값
/* VDI 체결토크식의 두 성분 [mm] — 여기에 축력 F [N]를 곱하면 토크 [N·mm]
     thread = 0.16·P + 0.58·d₂·μG   (리드각 + 나사면 마찰, d₂ = d − 0.6495P 유효경)
     head   = D_Km/2 · μK           (좌면 마찰)
   입력: d, p, D_Km [mm], mu 마찰계수 */
const kTerms=(d,p,mu,DKm)=>{
  const d2=d-0.6495*p;
  return {thread:0.16*p + 0.58*d2*mu, head:DKm/2*mu};   // 나사부 성분 · 좌면 성분
};
/* 등가 토크계수 K = M/(F·d) (무차원) — 계산은 K로 하지만 값은 위 세 항식 그대로다 */
const kOf=(d,p,mu,DKm)=>{const t=kTerms(d,p,mu,DKm);return (t.thread+t.head)/d;};
/* 전체 토크 중 나사부가 먹는 비율 — 비틀림 응력은 좌면 마찰이 아니라 이 성분만으로 생긴다.
   좌면 지름과 마찰계수에 따라 움직이므로 같은 식에서 직접 구한다. */
const tgFrac=(d,p,mu,DKm)=>{const t=kTerms(d,p,mu,DKm);return t.thread/(t.thread+t.head);};

/* ══════════════════════════════════════════════════════════
   와셔 — 외경·내경·두께는 규격 표에서 낸다. dhr은 "와셔가 있나"를 가르는
   플래그 겸 단면도 축척용 대표 배수로만 남는다 (평 2.2 · 대형 2.8은 규격 표의 중앙값).

   와셔가 하는 일은 두 가지로 나뉜다.
   · 마찰 — 머리가 와셔 위에서 미끄러지므로 D_Km 외경은 머리 좌면 dw 그대로, 내경만 와셔 내경.
   · 판재 면압 — 하중이 와셔 두께를 지나며 퍼진 지름으로 받는다.
       d_Wa = dw(머리) + 1.6·h(와셔 두께), 와셔 외경이 상한
     VDI 2230 Teil 1(2015)의 와셔 근사식으로 적용했다(원표 대조 필요). 와셔 외경 전체가
     닿는다고 보면 얇은 대형 와셔(ISO 7093 M10: 외경 30 · 두께 2.5)에서 면적이 2.4배
     넓게 잡혀 면압이 그만큼 낙관적으로 나왔다.

   스프링 와셔(DIN 127 B)를 넣되 이완 방지 효과는 모델에 넣지 않는다. 넣을 것이 없다 —
   적정 축력으로 조이면 완전히 눌려 평와셔와 같아지고, 눌린 뒤의 스프링 힘은 축력의
   1% 수준이다. NASA 체결 설계 지침과 Junker 횡진동 시험(DIN 65151) 모두 평와셔 대비
   이완 방지 효과가 없다고 본다. 그래서 계산은 평와셔와 동일하게 하고, "기대하는 기능이
   없다"는 사실을 검토 항목으로 말한다.
   스프링 1.75 = DIN 127 B 외경/호칭경 평균 (M3 2.07 · M8 1.78 · M20 1.61 — 호칭경이
   커질수록 작아진다). 평와셔(M5~M14 2.0d)보다 작아 면압 분산 효과도 머리 지름 수준이다.
   ══════════════════════════════════════════════════════════ */
/* 평·대형 와셔는 상수 배수를 쓰지 않는다. ISO 7089 외경은 M5~M14에서 정확히 2.0d이고
   M3~M4는 2.25~2.33d, M16 이상은 1.8d대로 내려간다. ISO 7093 대형은 3.0d대다.
   스프링(DIN 127 B)만 배수 평균 1.75d를 유지한다 — 규격 외경이 M3 2.07d에서
   M20 1.61d까지 단조 감소해 대표값 하나로 묶은 것이고, 치수 외에는 모델에 들어가지 않는다. */
const WASHER_D={
  flat:{1.6:4,2:5,2.5:6,3:7,4:9,5:10,6:12,8:16,10:20,12:24,14:28,16:30,18:34,20:37,22:39,24:44},
  wide:{3:9,4:12,5:15,6:18,8:24,10:30,12:37,14:44,16:50,20:60,24:72}
};
/* 와셔 두께 h (mm) — ISO 7089 / ISO 7093-1 / DIN 127 B(s). 판재 쪽 하중 확산 지름에 쓴다. */
const WASHER_T={
  flat:{1.6:.3,2:.3,2.5:.5,3:.5,4:.8,5:1,6:1.6,8:1.6,10:2,12:2.5,14:2.5,16:3,18:3,20:3,22:3,24:4},
  wide:{3:.8,4:1,5:1,6:1.6,8:2,10:2.5,12:3,14:3,16:3,20:4,24:5},
  spring:{3:.8,4:.9,5:1.2,6:1.6,8:2,10:2.2,12:2.5,14:3,16:3.5,18:3.5,20:4,22:4,24:5}
};
/* 와셔 내경 d1 min (mm) — ISO 7089 / 7093-1 공통. 머리-와셔 마찰 고리의 안쪽 지름이다. */
const WASHER_ID={1.6:1.7,2:2.2,2.5:2.7,3:3.2,4:4.3,5:5.3,6:6.4,8:8.4,10:10.5,12:13,14:15,16:17,18:19,20:21,22:23,24:25};
const WASHER={
  none:{label:"없음",  dhr:0,    desc:"볼트 머리가 직접 접촉"},
  flat:{label:"평와셔", dhr:2.20, tbl:"flat", ext:2.0, tExt:.2,
        desc:"외경 ISO 7089 (M5~M14는 2.0d) · 하중은 머리 좌면 + 1.6×두께까지 퍼진다고 봅니다"},
  wide:{label:"대형",   dhr:2.80, tbl:"wide", ext:3.0, tExt:.25,
        desc:"외경 ISO 7093 (약 3.0d) · 얇아서 외경 전체로 퍼지지 않습니다 — 머리 좌면 + 1.6×두께"},
  spring:{label:"스프링", dhr:1.75, spring:true, tExt:.2,
        desc:"외경 약 1.75d (DIN 127 B) · 이완 방지 효과는 없습니다"}
};
/* 와셔 외경 — 표에 있으면 규격값, 없으면 그 계열의 대표 배수로 외삽 */
const washerDia=(w,d)=>{
  const W=WASHER[w];
  if(!W||!W.dhr)return 0;
  return W.tbl ? (WASHER_D[W.tbl][d]||W.ext*d) : W.dhr*d;
};
/* 와셔 두께 h [mm] — 규격 표, 없으면 계열 대표 배수(tExt×d). 와셔 없음이면 0 */
const washerThk=(w,d)=>{
  const W=WASHER[w], T=W&&WASHER_T[W.tbl||(W.spring?"spring":"")];
  return W&&W.dhr ? ((T&&T[d])||W.tExt*d) : 0;
};
/* 스프링 와셔 내경은 DIN 127 B에서 d + 0.1~0.5 — 마찰 고리 안쪽 지름으로는 d×1.02로 충분하다 */
const washerId=(w,d)=>WASHER[w]&&WASHER[w].spring ? 1.02*d : (WASHER_ID[d]||1.05*d);

/* 목표 축력 %는 순수 인장 기준이라 비틀림을 더한 실제 항복 이용률과 다르다.
   VDI 체결 상태 식(FMzul, 비틀림 0.75배)으로 M10 건식은 70% → 86% · 80% → 98% · 90% → 111%다.
   이용률 90%(VDI ν)에 해당하는 목표 축력은 M10에서 MoS₂ 84% ~ 스테인리스 건식 69%이고,
   이 앱의 이용률은 VDI FMzul 식과 0.1pt 안에서 일치한다(M6·M10·M16 × μ 6종 대조).
   90% 옵션은 표준머리 조합의 70%가 이용률 100%를 넘지만 남긴다 — 저마찰(MoS₂)에서는
   97% "주의"로 쓸 자리가 있다. */
/* 목표 축력 세그먼트 [% 항복] — 순수 인장 기준 Fwant = %/100 × As × σy */
const PL_SEG=[65,70,75,80,90];
/* 작용 하중 종류 — 값은 볼트 1개·접합면 1개 기준 [N]. 축방향은 분리, 횡방향은 미끄럼을 검토한다 */
const LOAD_SEG=[
  {v:"none",  label:"미입력"},
  {v:"axial", label:"축방향 인장"},
  {v:"shear", label:"횡방향 전단"}
];
/* 비나사부를 입력했을 때 어디까지 모델에 반영할지 — 누적 단계 */
const SLV_SEG=[
  {v:"geo",  label:"기하만",   desc:"런아웃·나사부 길이만 검사. 계산값은 안 바뀝니다"},
  {v:"embed",label:"이완 손실", desc:"이완 손실 10% 고정을 탄성 계산으로 대체"},
  {v:"phi",  label:"하중 계수", desc:"외력 중 볼트가 부담하는 몫으로 볼트 응력까지 검토"}
];
/* 해석 수준 순위 — 누적 단계라 "이 수준 이상이면" 비교(>=)로 쓴다 */
const SLV_RANK={geo:0,embed:1,phi:2};
/* 시판 표준 길이 (ISO 4762 계열) — 볼트 길이 슬라이더가 여기로 스냅한다 */
const BOLT_LEN=[3,4,5,6,8,10,12,14,16,18,20,22,25,28,30,35,40,45,50,55,60,65,70,80,90,100,110,120,130,140,150,160,180,200,220,240,260,280,300];
/* 사양 문자열이 받아들이는 길이 상한. parse()와 길이 슬라이더가 반드시 같은 값을 봐야 한다 —
   슬라이더가 이 위를 고르면 사양이 오류 상태로 떨어져 화살표 키 한 번에 앱이
   "길이 지원 범위 초과"로 바뀐다. M5에서 실제로 그랬다(슬라이더가 200을 골라 M5-200). */
const lenCapOf=d=>Math.min(300,30*d);

/* ══════════════════════════════════════════════════════════
   모델 상수 — 출처와 성격을 명시
   ══════════════════════════════════════════════════════════ */
const KNOCK    = 0.65;  // 나사산 변형 보정 — 경험 근사값 (문헌 0.6~0.85)
const K_SCAT   = 0.30;  // 토크계수 산포 ±30% → 축력 Feff/(1+0.3) ~ Feff/(1−0.3)
/* 뽑힘은 산포 상한 축력 Fhi에서 본다. 공칭 축력 기준 안전율 2.0은 K 산포 1/(1−0.3)=1.43을
   안에 품은 값이었다 — 산포를 Fhi로 드러내면서 나머지(공차·경험계수 불확실성)만 남긴다.
   2.0×0.7 = 1.4, "여유 작음" 경계 2.5×0.7 = 1.75. 판정 경계는 공칭 2.0·2.5와 같은 자리다. */
const STRIP_SF = 1.4;   // 뽑힘 안전율 — Fhi 기준 (공차·경험계수 불확실성)
const STRIP_WARN = 1.75;// 뽑힘 "여유 작음" 경계 — Fhi 기준
/* 조합응력 — 상태마다 비틀림 계수가 다르다 (VDI 2230 Teil 1).
   · 체결 상태: FMzul 식 σM,zul = ν·Rp0.2 / √(1 + 3·[3/2·(d₂/d₀)·(P/(π·d₂) + 1.155·μG)]²)
     탄성 τ = MG/Wp(Wp = π·d₀³/16, d₀ = 응력 지름 dS)로 쓰면 τ/σ = 2·(d₂/d₀)·(…)이므로
     식의 3/2는 탄성 τ의 0.75배와 같다(비틀림 단면의 소성 지지 효과).
   · 사용 상태: σred,B = √(σz,max² + 3·(kτ·τ)²), kτ = 0.5 (체결 후 비틀림 이완).
   예전에는 체결 상태에 사용 상태 계수 0.5를 써서 이용률이 6~7pt 낮게 나왔다
   (M10 8.8 건식 75%: 86% "적합" → VDI 92%). */
const KM_TAU   = 0.75;  // 체결 상태 비틀림 계수 — VDI FMzul 식의 3/2 계수
const K_TAU    = 0.5;   // 사용 상태 비틀림 감소계수 kτ — 외력 포함 볼트 응력에만
/* 설계 NG 대응 — 항목별 조치. 앞쪽일수록 변경 비용이 낮다. */
const FIX={
  strip:["물림 깊이 Le를 적합 기준선까지 늘린다 — 탭 깊이·보스 높이 확보",
         "탭 인서트 삽입 (헬리코일·코일서트·키서트) — 모재는 그대로 두고 나사산 내력만 올린다",
         "관통 구멍 + 너트 체결로 바꾸거나 용접 너트를 덧댄다",
         "목표 축력 %나 볼트 강도구분을 낮춰 탭에 걸리는 힘을 줄인다"],
  thin :["버링탭(익스트루전 탭)으로 물림 길이를 판 두께 이상으로 늘린다",
         "PEM 셀프클린칭 너트·리벳 너트를 압입한다",
         "판재 뒷면에 백업 플레이트나 용접 너트를 덧댄다"],
  poly :["금속 인서트(열압입·초음파·헬리코일)를 넣고 탭 모재를 인서트 재질로 바꿔 다시 계산한다",
         "수지 전용 셀프태핑 스크류(PT·델타PT 계열)로 바꾸고 제조사 권장 토크를 그대로 쓴다",
         "관통 구멍 + 금속 너트로 바꿔 축력을 금속끼리 받게 한다",
         "축력이 필요 없는 결합(스냅핏·접착·용착)을 검토한다"],
  util :["목표 축력(% 항복)을 한 단계 낮춘다",
         "상위 강도구분으로 올려 항복 여유를 확보한다",
         "토크법 대신 각도법·축력계로 체결해 산포를 줄인다"],
  bear :["와셔를 넣거나 대형 와셔로 좌면 지름을 키운다",
         "좌면이 넓은 머리 형상(버튼·플랜지)으로 바꾼다",
         "목표 축력을 낮추거나 좌면부에 강재 부시·경화 와셔를 넣는다"],
  lockG:["적색 고강도 대신 222(저강도) 또는 243(중강도)으로 바꾼다",
         "고정제 대신 기계적 이완방지(노드록 와셔·나일론 너트)를 쓴다"],
  lockC:["수지 모재에는 혐기성 고정제가 경화하지 않는다 — 기계적 이완방지로 바꾼다",
         "수지 전용 셀프태핑 스크류나 인서트 너트(열압입·초음파)를 쓴다"],
  load :["볼트 호칭경을 한 단계 올리거나 체결 개수를 늘린다",
         "목표 축력·강도구분을 올려 이완 후 잔존 축력을 확보한다",
         "마찰 전달 대신 핀·키·숄더로 전단하중을 직접 받게 한다"],
  runout:["볼트 길이를 줄여 비나사부가 체결 두께 안에 들어오게 한다",
          "전산(전조 나사) 볼트로 바꿔 비나사부를 없앤다",
          "스페이서·칼라를 넣어 체결 두께를 비나사부보다 크게 만든다",
          "탭 구멍 입구를 카운터보어로 확장해 샹크가 들어갈 자리를 만든다"],
  cslen :["접시는 호칭 길이에 머리가 포함된다 — 머리 높이보다 긴 길이를 쓴다",
          "소켓헤드로 바꾸면 호칭 길이가 머리 밑부터라 같은 숫자로도 성립한다",
          "사양 문자열의 길이 값이 맞는지 확인한다 (자릿수 오타)"],
  thlen :["나사부가 더 긴 볼트(전산 볼트)로 바꾼다",
          "물림 깊이 Le를 볼트의 실제 나사부 길이 안으로 줄인다",
          "볼트 길이를 늘려 나사부 길이를 확보한다"],
  reach :["볼트 길이를 늘려 물릴 나사부를 확보한다",
          "전산(전조 나사) 볼트로 바꿔 비나사부를 없앤다",
          "판재를 얇게 하거나 카운터보어로 좌면을 낮춰 물림에 쓸 길이를 늘린다",
          "목표 축력 %나 볼트 강도구분을 낮춰 필요 물림 자체를 줄인다"]
};

const EMBED    = 0.10;  // 임베딩/이완 손실 10%
const MU_JOINT = 0.15;  // 마찰 전달 접합면 마찰계수
const SF_AXIAL = 1.5;   // 축하중 분리 방지 안전율
const SF_SHEAR = 1.3;   // 횡하중 미끄럼 방지 안전율
const E_BOLT   = 205000;// 볼트 종탄성계수 [MPa] — 강재
const FZ_UM    = 5.0;   // 소성 임베딩량 [µm] — VDI 2230 Table 5.4 계열 중간값 (원표 대조 필요)
const FZ_UM_W  = 1.5;   // 와셔를 넣으면 접합면이 하나 늘어난다

/* 물림 미설정일 때의 시작 물림 — 호칭경의 1배. 예전에는 적합 기준이나 볼트 길이 전체를 가정해 토크가 높게 나왔다
   (M5-10 고정제: 10.5 N·m, 실제 물림 5 mm면 7.37). 규격값이 아니라 자체 시작값이고, 화면은 가정값임을 늘 밝힌다 */
const LE_START = 1.0;
const f1c=n=>n.toFixed(1);           // compute 안에서 쓰는 포맷 — 렌더 층 f1과 별개
/* 판정 경계를 넘은 값이 반올림 때문에 경계값처럼 보이지 않게 한다 — 이용률 100.4%가 "100%"로,
   뽑힘 여유 1.396배가 "1.40배"로 찍히면 NG인데 기준을 만족하는 숫자로 읽힌다.
   경계(thr)와의 대소가 반올림 후에도 그대로일 때까지 자릿수를 늘린다(최대 +3). */
const fmtCmp=(v,dig,thr)=>{
  if(!isFinite(v))return "—";
  const same=r=>thr.every(t=>Math.abs(v-t)<=1e-9*Math.max(1,Math.abs(t))||Math.sign(v-t)===Math.sign(r-t));
  for(let k=dig;k<=dig+3;k++){const s=v.toFixed(k); if(same(+s))return s;}
  return v.toFixed(dig+3);
};
/* 비율(0~1)을 정수 % 문자열로 — 경계 thr도 비율로 받는다 (예: pctCmp(util,[0.9,1.0])) */
const pctCmp=(r,thr)=>fmtCmp(r*100,0,thr.map(t=>t*100))+"%";
/* 유효단면적 As [mm²] = π/4·(d − 0.938194·P)² — ISO 898-1. 지름은 (유효경 d₂ + 골지름 d₃)/2 */
const stressArea=(d,p)=>{const x=d-0.938194*p;return PI/4*x*x;};
/* 탭 모재 전단강도 τu [MPa] = 0.6·σu × shear 보정(회주철 1.1, 그 외 1) — 0.6은 공학 통칙 */
const tauOf=m=>MAT[m].su*0.6*(MAT[m].shear||1);
/* 나사산 전단 면적 (Le 1mm당, 변형 보정 KNOCK 포함) — VDI 2230 R8 / Alexander 식에서 유도.
   · 암나사(탭 모재)는 수나사 바깥지름 d에서 잘린다:
       A_SGM = π·d·(Le/P)·[P/2 + (d − D₂)·tan30°] = 0.875·π·d·Le   (d − D₂ = 0.649519P)
   · 수나사(볼트)는 암나사 안지름 D₁에서 잘린다:
       A_SGS = π·D₁·(Le/P)·[P/2 + (d₂ − D₁)·tan30°] = 0.75·π·D₁·Le  (d₂ − D₁ = 0.433013P)
   모재가 볼트보다 강하거나(SCM440 + 8.8) 볼트가 약하면(A2-70 + S45C) 수나사가 먼저 뽑힌다.
   예전에는 암나사만 봐서 M10 8.8 + SCM440 Le 6에서 여유 2.43배·토크 제한 없음이었는데,
   수나사 기준으로는 1.42배라 하향 제한 대상이었다. */
const stripKInt=(d,tau)=>0.875*PI*d*tau*KNOCK;
const stripKExt=(d,p,suBolt)=>0.75*PI*(d-1.082532*p)*(0.6*suBolt)*KNOCK;
/* 비틀림 극단면계수 — VDI는 응력 지름 d₀ = dS = (d₂+d₃)/2 로 잡는다 */
const polarMod=(d,p)=>{const dS=d-0.938194*p;return PI*Math.pow(dS,3)/16;};

/* 머리 좌면 지름 dw — 마찰 지름(D_Km)과 좌면 면적 양쪽의 기준. 원추(접시)는 null */
function headSeatDia(d,H){
  if(H.cone)return null;
  if(H.iso)return DW_4762[d]||0.94*(DHEAD[d]||1.65*d);
  if(H.iso7380)return DW_DK_BTN*btnHead(d);
  return H.dhr?H.dhr*d:null;
}
/* 좌면 기하 — 마찰과 판재 면압을 따로 낸다.
   원추 좌면 판정이 와셔보다 앞에 와야 한다. 접시머리는 카운터싱크에 앉으므로
   평와셔가 좌면이 될 수 없는데, 와셔를 먼저 보면 있지도 않은 좌면 면압이
   "적합"으로 계산돼 나온다(접시+평와셔에서 110 MPa가 뜨던 자리).
     dwH  : 머리 좌면 지름 (미끄럼 계면 외경)
     dIn  : 미끄럼 계면 내경 — 와셔 내경, 없으면 구멍 지름
     DKm  : (dwH + dIn)/2 — 체결토크식의 좌면 마찰 지름
     Db   : 판재 면압을 받는 외경 — 와셔면 dwH + 1.6·h(와셔 외경 상한), 없으면 dwH. 접시는 null
     dLoad: 하중이 판재로 들어가는 원 — 부재 강성용. 접시는 ISO 10642 이론 머리 지름 2.24d */
function seatGeom(d,head,washer){
  const H=HEAD[head], hole=HOLE_R*d;
  if(H.cone){
    const dk=H.dkr*d;
    return {dwH:null,dIn:hole,DKm:(dk+hole)/2,Db:null,dLoad:dk,wOD:0,wT:0};
  }
  const dwH=headSeatDia(d,H)||1.5*d;
  const W=WASHER[washer];
  let dIn=hole, Db=dwH, wOD=0, wT=0;
  if(W&&W.dhr>0){                                // 별도 와셔 — 머리는 이 와셔 위에서 돈다
    wOD=washerDia(washer,d); wT=washerThk(washer,d);
    dIn=H.semsW?d:washerId(washer,d);
    Db=Math.min(wOD,dwH+1.6*wT);
  }else if(H.semsW){                             // 와셔 일체형 — 같은 모델, 와셔 내경은 볼트에 물린 d
    wOD=H.semsW*d; wT=WASHER_T.flat[d]||0.2*d;
    dIn=d;
    Db=Math.min(wOD,dwH+1.6*wT);
  }
  return {dwH,dIn,DKm:(dwH+dIn)/2,Db,dLoad:Db,wOD,wT};
}

/* ══════════════════════════════════════════════════════════
   핵심 계산
   ══════════════════════════════════════════════════════════ */
/* 체결부 한 건을 계산한다 — DOM·전역 상태를 읽지 않는 순수 함수(render·사내 시험 예측이 함께 쓴다).
   입력 o
     d, pitch [mm] · cls 강도구분 · head 머리 · mat 탭 모재 · k 마찰 조건 · washer · lock 고정제
     preload 목표 축력 [% 항복] · Le 물림 깊이 [mm] (0 = 미설정) · len 볼트 길이 [mm] | null
     shank 비나사부 [mm] · slevel 해석 수준 · loadType/load 작용 하중 [N]
     pend  render가 넘기는 "판재보다 짧은 길이" 보류 정보 {grip, Le} — 있으면 물림 0으로 계산
   _probe  true면 내부 재귀 호출(Le를 기준선으로 옮겨 "Le만으로 적합해지나"를 볼 때) — 재귀를 끊는다
   출력 R (주요 값)
     Trec 권장 토크 [N·m] · Feff 적용 축력 [N] · Flo/Fhi 산포 하한·상한 축력 [N]
     util 체결 중 항복 이용률 (0~1) · Tbreak 예상 파단 토크 [N·m] · pBear 좌면 면압 [MPa]
     LeMin/LeOk 최소·적합 물림 [mm] · checks 검토 항목 배열 · lvl/tag/txt 종합 판정
   순서: 좌면 기하·K → 강도·목표 축력 → 길이 기하 → 뽑힘·하향 제한 → 토크 → 산포 → 응력
         → 면압 → 컴플라이언스(선택) → 고정제 → 하중 → 검토 항목 → 종합 판정 */
function compute(o,_probe){
  const p=o.pitch, d=o.d, H=HEAD[o.head], M=MAT[o.mat], F_=KF[o.k];
  /* 접시머리에 평와셔를 끼울 자리는 없다 — 선택돼 있어도 무시하고 그 사실을 알린다.
     좌면 지름·이완 손실·단면도가 전부 이 하나를 보게 묶어 둔다. */
  const washerSel=o.washer||"none";
  const washerIgnored = washerSel!=="none" && !!H.cone;
  const washer = washerIgnored ? "none" : washerSel;
  const washerOn = washer!=="none";

  /* 좌면 기하를 토크보다 먼저 잡는다 — 마찰 토크의 좌면 성분이 D_Km에 비례한다.
     D_Km은 머리 좌면(미끄럼 계면)에서, 면압 지름 Db는 판재 쪽 하중 확산 지름에서 온다.
     Db는 면압을 "검토할 수 있는" 지름이라 접시는 null이지만, 마찰은 원추 좌면에서도
     생기므로 이론 머리 지름(ISO 10642 2.24d)으로 받는다. */
  const SG = seatGeom(d,o.head,washer);
  const Db = SG.Db, dLoad = SG.dLoad, DKm = SG.DKm;
  const mu = F_.mu;
  const K  = kOf(d,p,mu,DKm);
  /* 마찰등급 폭이 만드는 토크 폭 — ±30% 산포와 별개로 "등급을 잘못 고르면" 생기는 오차다 */
  const Klo = kOf(d,p,F_.band[0],DKm), Khi = kOf(d,p,F_.band[1],DKm);

  /* 선택한 강도구분을 그대로 쓴다. 예전에는 접시·저두·버튼을 10.9로 몰래 낮췄지만,
     ISO 10642 · ISO 14581 · JIS B 1194 모두 12.9를 포함한다 — 규격은 등급을 제한하지
     않고 하중을 깎는다. 등급이 공급 관행을 넘으면 검토 항목에서 경고한다. */
  const cls=o.cls, C=clsOf(cls,d);

  /* 항복 하중 Fy · 인장 파단 하중 Fu [N] = As [mm²] × σy·σu [MPa] */
  const As=stressArea(d,p), Fy=As*C.sy, Fu=As*C.su;

  /* 머리 형상 제한은 축력에 먼저 적용 — 토크와 축력의 정합성 확보 */
  const Fwant = o.preload/100*Fy;      // 제한 전 목표
  const Fhead = Fwant*H.fp;            // 조일 수 있는 축력 (육각홀 제한 반영)
  let Feff = Fhead;                    // 최종 적용 축력
  const FuHead = Fu*H.fu;              // 머리 내력 한계 — 파단은 여기서 난다

  /* ── 체결부 기하 ─────────────────────────────────────────
     길이 세 개를 구분해야 한다. 예전에는 Lu 하나로 둘을 겸해 접시머리의 체결 두께가
     머리 높이만큼 얇게 나왔다 (접시 M6-16 Le6 → 6.3mm로 표시, 실제 판재는 10mm).

     · Lu    = L − 머리높이  : 볼트에서 머리 밑 원통부 길이. "얼마나 물릴 수 있나"
     · Lk    = L − Le        : 체결 두께 = 클램프되는 판재 두께.
                               접시는 머리가 판에 잠기므로 카운터싱크도 판재의 일부다.
                               표준머리는 L이 머리 밑부터라 두 식이 같은 값이 된다.
     · Lbore = Lu − Le       : 판재 안에서 볼트 원통부가 지나는 구간.
                               접시는 카운터싱크 아래쪽만 남는다 — 샹크가 들어갈 자리다. */
  const headH= H.cone?cskHead(d):0;            // 접시는 호칭 길이에 머리가 포함된다
  /* 접시는 호칭 길이가 머리를 포함하므로 머리 높이보다 짧은 길이는 성립하지 않는다.
     그냥 빼면 Lu가 음수가 되고, LeReach가 0으로 뭉개져 검토 항목이 "비나사부가 볼트를
     다 먹었다"고 — 비나사부가 0인데도 — 엉뚱한 범인을 지목했다. 성립 불가를 따로 잡는다. */
  const lenOK   = o.len!=null && o.len>0;
  const shortCs = lenOK && !!H.cone && o.len<=headH;
  const Lu   = (lenOK && !shortCs) ? o.len-headH : null;   // 머리 밑 원통부 길이
  const ls   = Math.max(0,o.shank||0);
  /* 볼트가 내줄 수 있는 최대 물림 — 판재 두께 0을 가정한 최선의 경우.
     비나사부와 불완전 나사 2피치에는 물릴 나사산이 없으므로 뺀다. */
  const LeReach = Lu==null ? null : Math.max(0, ls>0 ? Lu-ls-2*p : Lu);
  /* 물릴 나사부가 하나도 남지 않는 경우 — 접시 머리보다 짧은 볼트(Lu 자체가 성립 불가)와
     비나사부가 나사부를 다 먹은 경우 둘 다 여기로 모인다. 예전에는 이 두 갈래가 하향
     제한을 그냥 건너뛰어서, 성립하지 않는 체결부가 전 구간 최대 토크를 표시했다 —
     M10-20에 비나사부 18mm를 넣으면 NG 없이 105 N·m(17.6mm면 0.75 N·m)가 나왔고,
     접시 M5는 길이 3mm에서 7.5 N·m, 4mm에서 1.9 N·m로 길수록 토크가 떨어졌다.
     세 번째 갈래는 판재보다 짧은 길이다 — render가 맞춰 둔 판재·물림을 지우지 않고 보류한
     상태(lePending)를 pend로 넘긴다. 볼트 끝이 판재 안에 있으니 물릴 나사부가 없다. 예전에는
     이때 Le 0이 "미설정"으로 읽혀 판재 두께 0을 가정한 토크가 나왔다(M5-12 Le 6 → M5-6에서 10.9 N·m). */
  const pend    = (o.pend && !(o.Le>0)) ? o.pend : null;
  const noReach = lenOK && (shortCs || LeReach<1e-6 || !!pend);

  /* 나사산 뽑힘 — Fstrip은 Le에 정비례하므로 계수 stripK로 묶어 둔다.
     암나사(탭 모재)와 수나사(볼트) 중 약한 쪽이 지배한다. */
  const tauU   = tauOf(o.mat);
  const kInt   = stripKInt(d,tauU);            // 암나사 — 모재 τu, 바깥지름 d
  const kExt   = stripKExt(d,p,C.su);          // 수나사 — 볼트 τ = 0.6·σu, 안지름 D₁
  const stripExt = kExt<kInt;                  // 수나사가 먼저 뽑히는 조합
  const stripK = Math.min(kInt,kExt);          // Fstrip = stripK × Le
  const hasLe  = o.Le>0;
  const Ats    = hasLe?0.875*PI*d*o.Le*KNOCK:null;   // 암나사 전단 면적 (표시용)
  const Fstrip = hasLe?stripK*o.Le:null;
  const LeMin  = FuHead/stripK;                // 볼트(머리 내력 포함)가 먼저 파단하는 물림
  /* 뽑힘은 산포 상한 축력에서 본다 — 같은 토크라도 마찰이 낮게 나온 볼트는 Fhi까지 들어간다.
     제한 전 기준(Fhead)으로 잡아야 "하향 제한이 필요한가"를 판단할 수 있다. */
  const FhiHead= Fhead/(1-K_SCAT);
  const margin = hasLe?Fstrip/FhiHead:null;
  /* 판정이 "적합"으로 바뀌는 최소 Le — Le에 의존하는 검토만 고려.
     기하보다 뒤에 두면 도달 가능성 판단에 쓸 수 없어 여기서 구한다.
     박판·소수 나사산 경계(thinRegime: 3산 미만 또는 Le 2.5mm 미만)도 Le 검토다. 3산은 6산이
     덮지만 2.5mm는 6p가 2.5보다 작은 M1.6·M2와 세목 M2.5·M3에서 따로 걸린다 — 빠져 있으면
     기준선(예: M2 A2-70 2.4mm)에서 "범위 밖" NG가 떠 기준 눈금이 막히고, 판정이 "적합"인
     Le 3.0에서도 "Le만으로는 적합해지지 않습니다"라고 안내했다. */
  const LeOk = Math.max(
    STRIP_WARN*FhiHead/stripK,    // 뽑힘 여유 1.75배 (Fhi 기준)
    6*p,                          // 유효 나사산 6산 (박판 경계 3산도 여기서 충족)
    2.5,                          // 박판·소수 나사산 경계 Le 2.5mm
    M.thin?4:0,                   // 박판 모재 최소 물림
    LeMin                         // 볼트가 먼저 파단하는 조건
  );
  /* Le 미설정의 "탭 충분 가정"은 볼트가 그만큼 물릴 수 있을 때만 성립한다.
     짧은 볼트는 판재 두께 0을 가정해도 기준 물림에 못 닿으므로 도달 가능한
     최대 물림으로 축력을 묶는다 — 그래야 길이를 바꾸면 토크가 따라 움직인다.
     물릴 나사부가 없으면(noReach) 가정할 물림도 없다 — 남겨 두면 계산 근거·단면도가
     물림 0인 체결부에 "가정 물림"을 적는다. */
  const LeStart  = Math.min(LeOk,LE_START*d);
  const LeAssume = (!hasLe&&!noReach) ? Math.min(LeStart,LeReach!=null?LeReach:Infinity) : null;
  /* 가정값이 기준값이 아니라 길이 한도에서 왔는지 — 문구를 여기로 갈라야 한다.
     reachLimited(토크까지 깎였는지)와는 다르다. 한도에 걸렸어도 뽑힘 여유가
     남아 토크는 그대로일 수 있다. */
  const reachCapped = LeAssume!=null && LeAssume < LeStart-1e-9;
  /* 하향 제한 — Fhi = Feff/(1−K_SCAT)가 Fstrip/STRIP_SF를 넘지 않게 공칭 축력을 깎는다 */
  const capOf=Fs=>Fs/STRIP_SF*(1-K_SCAT);
  let limited=false, reachLimited=false;
  if(hasLe){
    if(capOf(Fstrip) < Feff){ Feff=capOf(Fstrip); limited=true; }
  }else if(noReach){
    Feff=0; limited=true; reachLimited=true;    // 물릴 나사산이 없으면 걸 수 있는 축력도 없다
  }else if(LeAssume!=null){
    const Fa=stripK*LeAssume;
    if(capOf(Fa) < Feff){ Feff=capOf(Fa); limited=true; reachLimited=reachCapped; }
  }
  /* 화면·단면도가 함께 쓰는 표시용 물림 — 미설정이면 가정값, 그마저 없으면 기준값 */
  const LeShow = hasLe?o.Le:(noReach?0:(LeAssume!=null?LeAssume:LeOk));

  /* 권장 토크 [N·m] = K × Feff [N] × d [mm] ÷ 1000. K가 VDI 세 항식을 F·d로 나눈 값이라
     M = Feff·[0.16P + 0.58·d₂·μG + D_Km/2·μK] 와 같은 숫자다 */
  const Trec   = K*Feff*d/1000;
  /* 예상 파단 하중 [N] — 볼트(머리 내력 포함)와 나사산 뽑힘 중 약한 쪽. 같은 K로 토크로 환산한다.
     Le 미설정이면 가정 물림, 물림 0이면 0 */
  const Fbreak = hasLe    ? Math.min(FuHead,Fstrip)
               : noReach  ? 0
               : LeAssume!=null ? Math.min(FuHead,stripK*LeAssume)
               : FuHead;
  const Tbreak = K*Fbreak*d/1000;
  /* 파단 위치 — 검토 항목·단면도·종합 문구가 같은 말을 하게 한 곳에서 정한다 */
  const breakMode = !hasLe ? null
                  : Fstrip<FuHead ? (stripExt?"strip-ext":"strip-int")
                  : H.rl ? "head" : "shank";

  /* 축력 산포 (토크 고정, K가 흔들림) */
  const Flo = Feff/(1+K_SCAT), Fhi = Feff/(1-K_SCAT);

  /* 체결 중 조합응력 (인장 + 비틀림) — VDI 2230 체결 상태(FMzul 식)
     τ는 나사부 토크 MG = F·(0.16P + 0.58·d₂·μG)를 응력 지름 기준 Wp로 나눈 탄성값이고,
     등가응력에는 FMzul 식의 3/2 계수(= 탄성 τ의 0.75배)로 들어간다. */
  const Wp    = polarMod(d,p);
  const sigma = Feff/As;
  const tgf   = tgFrac(d,p,mu,DKm);          // 이 형상·마찰에서의 실제 나사부 토크 비율
  const tau   = tgf*(K*Feff*d)/Wp;
  const sigEq = Math.sqrt(sigma*sigma + 3*Math.pow(KM_TAU*tau,2));
  const util  = sigEq/C.sy;
  /* 산포 상한 Fhi에서의 이용률 — 판정은 공칭(목표 축력 %)으로 하되, 토크법의 상한 쪽에서
     항복을 넘는다는 사실은 따로 알린다. 응력은 축력에 비례하므로 util/(1−K_SCAT)다. */
  const utilHi = util/(1-K_SCAT);

  /* 좌면 면압 — 판재 쪽. 상한 축력으로 검토 */
  let pBear=null, pRatio=null, pHW=null;
  if(Db){
    /* 좌면 면적 Ab [mm²] = π/4·(Db² − 구멍²), 면압 p = Fhi / Ab [MPa], 한계 면압 pG와 비 */
    const Ab=PI/4*(Db*Db - Math.pow(HOLE_R*d,2));
    pBear = Fhi/Ab;
    pRatio= pBear/M.pG;
  }
  /* 머리-와셔 면압 — 와셔 경도(ISO 7089 200HV/300HV)에 따라 한계가 달라 판정하지 않고
     계산 근거에 값만 보인다 */
  if(SG.wOD>0 && SG.dwH) pHW = Fhi/(PI/4*(SG.dwH*SG.dwH - SG.dIn*SG.dIn));

  /* ── 비나사부 · 탄성 컴플라이언스 ──────────────────────
     볼트 길이에서 물림 Le를 빼면 체결 두께 Lk가 나온다.
     비나사부 ls까지 알면 볼트를 구간별로 나눠 컴플라이언스를 쌓을 수 있고,
     그러면 이완 손실을 고정 비율이 아니라 변위 f_Z에서 직접 구할 수 있다.
     볼트 쪽 구간 분해는 원통부 Lbore로, 부재 쪽 압축 원추는 실제 클램프 두께 Lk로 나눈다.
     접시의 카운터싱크 구간은 원통이 아니라 원추라 볼트 구간에 넣지 않고,
     머리 변형 항 δSK(0.5d)가 대신 받는 것으로 본다 — VDI에 접시머리 모델은 없다. */
  const AN   = PI/4*d*d;                       // 비나사부(전경) 단면적
  const dRoot= d-1.226869*p, Ad3=PI/4*dRoot*dRoot;
  /* 성립 불가 길이(shortCs)에서는 체결 두께도 뜻이 없다 — Lbore만 null이고 Lk는 값이
     남으면 화면이 "체결 두께 0.1mm"처럼 존재하지 않는 치수를 보여준다. */
  const Lk   = (lenOK&&!shortCs&&hasLe) ? o.len-o.Le : null;  // 체결 두께 = 판재 두께
  const Lbore= (Lu!=null&&hasLe) ? Lu-o.Le : null;                 // 판재 안 원통 구간
  const slv  = SLV_RANK[o.slevel]!=null ? o.slevel : "embed";
  const shankOn = ls>0 && Lbore!=null && Lbore>0;
  const lg   = shankOn ? Math.max(0,Lbore-Math.min(ls,Lbore)) : null;

  let dS=null,dP=null,phi=null,Fz=null,embedCalc=null,embedCapped=false,turnDeg=null;
  /* 하중 도입 원 지름은 위에서 잡은 dLoad를 그대로 쓴다 — 마찰 좌면과 하중이 판재로
     퍼지기 시작하는 원이 같은 원이다. 접시는 ISO 10642 이론 머리 지름 2.24d. */
  if(shankOn){
    /* 볼트 컴플라이언스 — VDI 2230 Part 1 구간 분해 */
    const dSK = 0.5*d/(E_BOLT*AN);                      // 머리
    const d1  = Math.min(ls,Lbore)/(E_BOLT*AN);         // 비나사부
    const dGew= lg/(E_BOLT*Ad3);                        // 그립 안 미물림 나사부
    const dGM = 0.5*d/(E_BOLT*Ad3)+0.4*d/(M.E*AN);      // 물림 나사부 + 탭 모재
    dS = dSK+d1+dGew+dGM;
    /* 부재 컴플라이언스 — Rötscher 30° 압축 원추 (Shigley).
       탭 조인트라 유효 그립에 d/2를 더하고 같은 원추 2개 직렬로 본다. */
    const dw=dLoad, t=(Lk+d/2)/2;
    const num=dw!=null?(1.155*t+dw-d)*(dw+d):0, den=dw!=null?(1.155*t+dw+d)*(dw-d):0;
    if(dw!=null && dw>d*1.02 && den>0 && num/den>1){
      dP = 2*Math.log(num/den)/(0.5774*PI*M.E*d);       // 원추 2개 직렬
      const fZ=(FZ_UM+(washerOn?FZ_UM_W:0))/1000;
      Fz = fZ/(dS+dP);
      embedCalc = Fz/Feff;
      /* 축력 절반을 넘는 이완은 모델 밖이다 — 캡을 걸되 걸렸다는 사실을 남긴다 */
      if(embedCalc>0.5){ embedCalc=0.5; embedCapped=true; }
      /* 하중계수 — 도입계수 n은 알 수 없어 검토마다 보수 쪽을 따로 고른다.
         볼트 분담 F_SA = n·Φ·F_A는 n=1(최대), 클램프력 손실 (1−n·Φ)·F_A는 n=0(최대).
         n=1 하나로 둘 다 쓰면 분리 검토가 (1−Φ)만큼 낙관적이 된다. */
      phi = dP/(dS+dP);
      /* 각도법 참고값 — 밀착 후 필요한 회전각.
         볼트 신장 + 부재 압축을 모두 감아야 하고, 샹크 비틀림만큼 더 돌아간다. */
      const Ip=PI*Math.pow(d,4)/32;
      turnDeg = Feff*(dS+dP)/p*360 + tgf*(K*Feff*d)*ls/(79000*Ip)*180/PI;
    }
  }
  const useEmbed = shankOn && embedCalc!=null && SLV_RANK[slv]>=1;
  const usePhi   = shankOn && phi!=null && SLV_RANK[slv]>=2;
  const embedUse = useEmbed ? embedCalc : EMBED;

  /* ── 나사 고정제 · 제거 토크 ─────────────────────────
     T_제거 = 잔존 축력에 의한 마찰분 + 고정제 이탈분
     마찰분: K·d에는 피치 성분 +p/2π가 한 번 들어 있다. 풀 때는 이 항의 부호가
             뒤집히므로 두 번 빼야 한다 → (K·d − p/π). 한 번만 빼면 순수 마찰분이다.
     고정제분: TDS M10 값 × 호칭경 보정 × (실제 물림 / 표준 너트 높이) */
  const L = LOCK[o.lock||"none"];
  const Fserv0 = Feff*(1-embedUse);
  const Tfric = Math.max(0,Fserv0*(K*d - p/PI))/1000;
  let Tadh=0, Trem=null, remRatio=null;
  let adhBase=null;
  if(L.bk>0){
    const eng = hasLe ? o.Le : nutH(d);
    /* 이탈(breakaway)과 프리베일링 중 큰 쪽으로 보수 산정한다. 271·272·290은 프리베일이 더 커서
       실제로 쓰이는 값이 이탈 토크가 아니다 — 화면에 어느 쪽을 썼는지 밝힌다. */
    adhBase = L.pv>L.bk ? "pv" : "bk";
    Tadh = Math.max(L.bk,L.pv) * lockSizeF(d) * (eng/nutH(d)) * (M.act||0.0001);
    Trem = Tfric + Tadh;
  }

  /* 하중 대비 축력 — 클램프력 검토는 산포 하한 Flo에서 본다. 같은 토크라도 마찰이 높게
     나온 볼트는 Flo까지만 들어가고, 하중은 그 볼트가 견뎌야 한다(VDI의 FMmin 기준).
     공칭 축력으로 보면 M10 8.8 80% · 축하중 16 kN에서 1.11배 "주의"였지만,
     최소 축력 기준으로는 0.86배로 NG다.
     이완 손실은 탄성 계산이면 절대량 F_Z(축력과 무관한 변위에서 온다), 고정값이면 10%. */
  const Fserv = Fserv0;                // 공칭 축력의 이완 후 값 — 분해 토크·볼트 응력용
  const FservMin = Math.max(0, useEmbed ? Flo-embedCalc*Feff : Flo*(1-EMBED));
  let Freq=null, Fsa=null, sigMax=null, sigRedB=null;
  if(o.loadType!=="none" && o.load>0){
    if(o.loadType==="axial"){
      /* 분리 방지 — 도입계수 n=0 보수(외력 전량이 클램프력을 깎는다) */
      Freq = SF_AXIAL*o.load;
      /* 하중계수 수준에서만 볼트 분담분(n=1 보수)을 더해 사용 상태 응력을 본다.
         VDI 사용 상태: σred,B = √(σz,max² + 3·(kτ·τ)²), kτ = 0.5. 축력은 체결 이용률과
         같은 공칭 기준이다 — 산포 상한은 "산포 상한 이용률" 항목이 따로 말한다. */
      if(usePhi){
        Fsa = phi*o.load; sigMax = (Fserv+Fsa)/As;
        sigRedB = Math.sqrt(sigMax*sigMax + 3*Math.pow(K_TAU*tau,2));
      }
    }else{
      Freq = SF_SHEAR*o.load/MU_JOINT;   // 횡하중은 외력이 축방향이 아니라 Φ 무관
    }
  }

  /* 분해 토크 ÷ 예상 파단 토크 — 1을 넘으면 공구로 풀다가 볼트가 먼저 끊어진다 */
  if(Trem!==null) remRatio = Tbreak>0 ? Trem/Tbreak : null;
  /* 물린 나사산 수 = Le / P. 3산 미만이나 Le 2.5mm 미만은 판재 함몰·찢김이 지배해 모델 밖이다 */
  /* 소수 오차(4.8÷0.8 = 5.999…)로 딱 6산이 "6산 미만"이 되지 않게 다듬는다 */
  const threads = hasLe?Math.round(o.Le/p*1e6)/1e6:null;
  const thinRegime = hasLe && (threads<3 || o.Le<2.5);

  /* ── 검토 항목 ─────────────────────────────────────────── */
  /* 검토 항목 — 각 항목 {lvl, name, detail, val, kind, fix}
     lvl: ok 적합 · warn 주의 · bad 설계 NG · na 미검토(입력 부족) · info 판정에 넣지 않는 정보
     val: 오른쪽에 띄우는 값 문자열, fix: NG일 때 펼치는 대응 목록(FIX) */
  const checks=[];
  /* kind: "str"=구조 안전(설계 NG 가능) / "svc"=정비성(최대 주의까지)
     정비성 항목은 모델 불확실성이 커서 설계 판정을 뒤집지 않는다. */
  /* fix: 설계 NG일 때만 화면에 펼치는 대응 방법 */
  const add=(lvl,name,detail,val,kind,fix)=>{
    if(kind==="svc"&&lvl==="bad")lvl="warn";
    checks.push({lvl,name,detail,val,kind:kind||"str",fix:fix||null});
  };

  /* 뽑힘 여유는 산포 상한 축력 Fhi(제한 전) 대비. 어느 나사산이 지배하는지 문구에 밝힌다 */
  const stripWho = stripExt ? "수나사(볼트)" : "암나사(탭)";
  const govTxt = breakMode==="head" ? "머리 파단 지배" : "볼트 목 파단 지배";
  const mTxt = hasLe ? fmtCmp(margin,2,[1.0,STRIP_SF,STRIP_WARN])+"배" : "—";
  if(!hasLe) add("na","나사산 뽑힘","Le를 설정하면 검토합니다","—");
  else if(margin<1.0) add("bad","나사산 뽑힘",stripWho+" — 산포 상한 축력에서 뽑힘 · 즉시 재설계",mTxt,"str",FIX.strip);
  else if(margin<STRIP_SF) add("bad","나사산 뽑힘",stripWho+" 여유 부족 (산포 상한 기준 "+STRIP_SF.toFixed(1)+"배) · 토크를 하향 제한했습니다",mTxt,"str",FIX.strip);
  else if(o.Le<LeMin) add("warn","나사산 뽑힘","여유는 확보했으나 과하중 시 볼트보다 "+stripWho+" 나사산이 먼저 뽑힙니다",mTxt);
  else if(margin<STRIP_WARN) add("warn","나사산 뽑힘","기준은 만족하나 여유가 작습니다 ("+stripWho+" 지배)",mTxt);
  else add("ok","나사산 뽑힘",(stripExt?"수나사 쪽이 약하지만 ":"탭 내력 충분 · ")+govTxt,mTxt);

  const thTxt = hasLe ? fmtCmp(threads,1,[3,4,6])+"산" : "—";
  if(!hasLe) add("na","유효 나사산 수","Le를 설정하면 검토합니다","—");
  else if(threads<4) add("bad","유효 나사산 수","4산 미만 — 구조 안전 기준 미달",thTxt,"str",FIX.strip);
  else if(threads<6) add("warn","유효 나사산 수","6산 확보 권장",thTxt);
  else add("ok","유효 나사산 수","6산 이상 확보",thTxt);

  /* 볼트 길이 여유 — 판재 두께 0을 가정한 최선의 경우에도 기준을 만족하는지.
     Le 설정과 무관하게 "이 길이를 고른 것이 맞는가"를 보는 항목이다. */
  if(shortCs)
    add("bad","볼트 길이","접시머리 높이 "+f1c(headH)+" mm보다 짧은 볼트는 성립하지 않습니다 — "
        +"접시는 호칭 길이에 머리가 포함됩니다","M"+d+"×"+o.len,"str",FIX.cslen);
  else if(pend)
    add("bad","볼트 길이",(pend.grip!=null
        ?"볼트 길이 "+o.len+" mm가 판재 두께 "+f1c(pend.grip)+" mm를 넘지 못해 물릴 나사부가 없습니다"
        :"볼트 길이 "+o.len+" mm 안에 맞춰 둔 물림 "+f1c(pend.Le)+" mm가 들어가지 않습니다")
        +" — 축력을 만들 수 없습니다","0 mm","str",FIX.reach);
  else if(LeReach===null) add("na","볼트 길이 여유","볼트 길이를 입력하면 검토합니다","—");
  else if(LeReach<=0) add("bad","볼트 길이 여유",(ls>0
      ?"비나사부 "+ls.toFixed(1)+" mm(+불완전 나사 2피치)가 볼트를 다 먹어 물릴 나사부가 없습니다"
      :"물릴 나사부가 남지 않습니다")+" — 축력을 만들 수 없습니다","0 mm","str",FIX.reach);
  else if(LeReach<LeMin)
    add("bad","볼트 길이 여유","판재 두께 0을 가정해도 최대 물림 "+fmtCmp(LeReach,1,[LeMin])
        +" mm < 최소 "+LeMin.toFixed(1)+" mm — 볼트가 짧습니다",fmtCmp(LeReach,1,[LeMin])+" mm","str",FIX.reach);
  else if(LeReach<LeOk)
    add("warn","볼트 길이 여유","최대 물림 "+fmtCmp(LeReach,1,[LeOk])+" mm로는 적합 기준 "
        +LeOk.toFixed(1)+" mm에 못 미칩니다 — 판재를 0으로 해도 여유가 없습니다",fmtCmp(LeReach,1,[LeOk])+" mm");
  else
    add("ok","볼트 길이 여유","적합 기준 "+LeOk.toFixed(1)+" mm까지 물릴 여지가 있습니다",LeReach.toFixed(1)+" mm");

  /* 비나사부 기하 — 입력했을 때만. 해석 수준과 무관하게 항상 검사한다 */
  if(ls>0){
    if(Lu==null) add("na","나사 런아웃","볼트 길이를 입력하면 검토합니다","—");
    else if(!hasLe) add("na","나사 런아웃","Le를 설정하면 검토합니다","—");
    else if(Lbore<=0)
      add("bad","나사 런아웃","물림 "+o.Le.toFixed(1)+" mm가 머리 밑 길이 "+Lu.toFixed(1)+" mm보다 깁니다 — 사양을 확인하세요",
          "체결 두께 0","str",FIX.thlen);
    else if(ls>=Lu)
      /* 설계 문제가 아니라 입력이 성립하지 않는 경우 — 음수 나사부 길이를 보여주지 않는다 */
      add("bad","비나사부 입력","비나사부 "+ls.toFixed(1)+" mm가 머리 밑 길이 "+Lu.toFixed(1)
          +" mm 이상입니다 — 나사부가 남지 않는 볼트입니다",ls.toFixed(1)+" mm","str",FIX.thlen);
    else{
      /* 실물 볼트는 샹크와 완전나사부 사이에 불완전 나사부가 1~2피치 있다.
         샹크가 들어갈 자리는 판재 두께가 아니라 그 안의 원통 구간 Lbore다 —
         접시는 카운터싱크가 머리 몫이라 그만큼 좁다. */
      const lsEff=ls+2*p, slack=Lbore-lsEff;
      if(slack<0)
        add("bad","나사 런아웃","비나사부 "+lsEff.toFixed(1)+" mm(불완전 나사 2피치 포함) > 볼트가 지나는 구간 "+Lbore.toFixed(1)
            +" mm — 샹크가 탭 면에 먼저 닿아 축력이 생기지 않습니다","+"+(-slack).toFixed(1)+" mm","str",FIX.runout);
      else if(slack<Lbore*0.1)
        add("warn","나사 런아웃","체결 두께에 근접 — 공차에 따라 샹크가 먼저 닿을 수 있습니다",slack.toFixed(1)+" mm 여유");
      else
        add("ok","나사 런아웃","샹크가 체결 두께 안에 들어옵니다",slack.toFixed(1)+" mm 여유");

      const thAvail=Lu-ls;                       // 볼트에 실제로 있는 나사부 길이
      if(o.Le>thAvail)
        add("bad","볼트 나사부 길이","물림 "+o.Le.toFixed(1)+" mm > 볼트 나사부 "+thAvail.toFixed(1)
            +" mm — 없는 나사산을 가정하고 있습니다",thAvail.toFixed(1)+" mm","str",FIX.thlen);
      else
        add("ok","볼트 나사부 길이","나사부 "+thAvail.toFixed(1)+" mm 중 "+o.Le.toFixed(1)+" mm 물림",thAvail.toFixed(1)+" mm");
    }
  }

  /* 수지 탭은 나사산 전단 이전에 크리프가 축력을 빼앗는다 — 정적 강도 모델의 전제가 없다.
     박판보다 먼저 걸러야 두 항목이 겹치지 않는다. */
  if(M.poly)
    add("bad","모델 적용 범위","수지 모재 — 크리프·응력완화로 축력이 시간에 따라 빠집니다. 정적 나사산 전단 모델로는 판정할 수 없습니다","범위 밖","str",FIX.poly);
  else if(thinRegime)
    add("bad","모델 적용 범위","박판·소수 나사산 — 판재 함몰/찢김이 지배. 이 계산은 근거가 되지 못합니다","범위 밖","str",FIX.thin);
  else if(hasLe && M.thin && o.Le<4)
    add("warn","모델 적용 범위","박판 모재에 얕은 물림 — 실물 검증 필요","주의");

  /* 내력 감소 머리 — 규격이 등급을 막지 않으므로 낮추지 않고 알린다.
     12.9는 경도가 높아 수소취성에 취약하고, 등급을 올려도 육각홀이 먼저 한계라
     걸 수 있는 토크가 거의 안 늘어난다 (Bossard 감액표 M10: 08.8 35 / 010.9 38 N·m). */
  if(H.rl){
    /* 머리가 먼저 진다는 사실은 이 머리 형상을 고르면 항상 참이므로 별도 항목으로
       매번 경고하지 않는다. 그러면 접시·버튼은 영원히 "적합"이 못 되고 판정이 무의미해진다.
       상시 사실은 설명문과 모델 한계에 두고, 항목은 등급 선택만 판정한다. */
    const headNote="머리 단면이 나사부보다 작아 파단은 머리에서 납니다 — 안전 관련 체결부에는 소켓헤드를 쓰세요";
    if(cls==="12.9")
      add("warn","머리 내력 등급","12.9는 수소취성에 취약합니다(390 HV 초과). 등급을 올려도 육각홀 한계 때문에 "
          +"조일 수 있는 토크는 거의 늘지 않습니다 — 10.9 권장. "+headNote,cls);
    else
      add("ok","머리 내력 등급","머리 내력 "+(H.fu*100).toFixed(0)+"%(규격) · 조임 축력 "
          +(H.fp*100).toFixed(0)+"%(제조사) 반영. "+headNote,cls);
  }
  /* 저두는 육각홀이 얕아 볼트가 끊어지기 전에 렌치 홀이 먼저 뭉개진다. 계수로 표현되지 않는
     모드라(모델 한계 4) 계산으로는 못 잡고, 그래서 화면에서 말로 알린다. 지금까지 저두를 고르면
     검토 항목이 아무 말도 하지 않았다 — rl 플래그가 없어서다.
     rl과 같은 원칙을 따른다: 상시 참인 사실로 매번 경고하면 저두는 영원히 "적합"이 못 되므로
     항목은 등급 선택만 판정하고, 상시 사실은 설명문에 붙인다. */
  if(H.socket){
    const sockNote="육각홀이 얕아 볼트보다 렌치 홀이 먼저 뭉개집니다 — 이 모델은 그 한계를 계산하지 않습니다";
    if(cls==="12.9")
      add("warn","저두 육각홀","등급을 올려도 얕은 육각홀이 먼저 한계라 걸 수 있는 토크가 늘지 않습니다. "
          +sockNote+" · 10.9 이하 권장",cls);
    else
      add("ok","저두 육각홀","감액 "+(H.fp*100).toFixed(0)+"%(사내 파단 1점 기준) 반영. "+sockNote,cls);
  }
  /* 공급 관행 등급 — 규격 제한이 아니라 시장에서 그 등급으로 나오지 않는다는 뜻.
     등급 이름 순서가 아니라 σu로 비교한다. A2-70(700)은 8.8(800)보다 약하므로 통과해야
     하는데, 이름을 한 줄로 세우면 스테인리스가 위로 올라가 사내 실측 조건(SEMS+A2-70)에
     엉뚱한 경고가 붙었다. */
  if(H.sup&&C.su>clsOf(H.sup,d).su)
    add("warn","공급 등급",H.label+"는 통상 σu "+CLS[H.sup].su+" MPa(예: "+H.sup+") 이하로 공급됩니다 — "
        +cls+" 실물이 있는지 확인하세요",cls,"svc");

  /* 접시에 와셔를 골라 둔 상태 — 조용히 무시하면 왜 좌면 면압이 "—"인지 알 수 없다 */
  if(washerIgnored)
    /* 라벨을 조사 앞에 그대로 붙이면 "대형가"·"스프링가"가 된다 — 괄호 안으로 넣어 피한다 */
    add("warn","와셔 선택","접시머리는 카운터싱크에 앉으므로 선택한 와셔("+WASHER[washerSel].label
        +")가 좌면이 되지 못합니다 — 와셔 없음으로 계산했습니다",WASHER[washerSel].label,"svc");

  /* 스프링 와셔 — 고르는 이유가 이완 방지인데 그 기능이 없다는 것이 요점이라 항목으로 말한다.
     rl·저두와 같은 원칙을 따른다: 상시 참인 사실은 설명문에 두고 항목은 판정 가능한 것만 본다 —
     여기서 판정 가능한 것은 "실제 이완방지 수단이 함께 있는가"다. */
  if(washerOn && WASHER[washer].spring){
    const soft = M.alu||M.thin||M.poly;
    const softNote = soft ? " 절단면이 "+M.label+" 좌면을 파먹을 수 있습니다." : "";
    if(L.bk>0)
      add("ok","스프링 와셔","이완은 나사 고정제가 막고 있습니다 — 스프링 와셔는 좌면 지름 분산에만 "
          +"기여합니다."+softNote,"보조 역할","svc");
    else
      add("warn","스프링 와셔","적정 축력으로 조이면 완전히 눌려 이완을 막지 못합니다 "
          +"(NASA 지침 · Junker 횡진동 시험). 이완이 걱정되면 나사 고정제나 쐐기형(노드록) 와셔를 "
          +"쓰세요."+softNote,"이완 방지 없음","svc");
  }

  const uTxt=pctCmp(util,[0.90,1.0]);
  if(util>1.0) add("bad","체결 중 조합응력","인장+비틀림 등가응력이 항복 초과 — 축력 설정을 낮추세요",uTxt,"str",FIX.util);
  else if(util>0.90) add("warn","체결 중 조합응력","VDI 기준 이용률 90% 초과 — 여유 없음",uTxt);
  else add("ok","체결 중 조합응력","항복 이용률 적정 (공칭 축력 · VDI 체결 상태)",uTxt);
  /* 산포 상한 이용률 — 토크법에서는 거의 모든 목표 축력에서 상한 쪽이 항복을 넘는다
     (M10 건식 65%도 Fhi에서 114%). 상시 참에 가까운 사실이라 판정(주의·NG)으로 세우면
     어떤 설정도 "적합"이 될 수 없으므로, 판정에 넣지 않는 정보 등급(info)으로 보인다. */
  if(Feff>0){
    if(utilHi>1.0)
      add("info","산포 상한 이용률","마찰 산포 상한(축력 "+Math.round(Fhi).toLocaleString()+" N, 공칭의 "
          +(1/(1-K_SCAT)).toFixed(2)+"배)에서는 항복을 넘을 수 있습니다 — 토크법의 한계입니다. "
          +"안전 관련 체결부는 각도법·축력계로 산포를 줄이세요",pctCmp(utilHi,[1.0]));
    else
      add("ok","산포 상한 이용률","마찰 산포 상한에서도 항복 이내",pctCmp(utilHi,[1.0]));
  }

  /* 좌면을 받는 것은 클램프 판재인데 이 모델은 탭 모재 물성으로 계산한다.
     가정을 통과할 때만 밝히면 정작 NG를 낼 때 근거를 숨기는 셈이라 세 갈래 모두에 적는다 —
     강재 브래킷을 알루미늄 하우징에 조이면 없는 NG가, 그 반대면 있는 NG가 사라진다. */
  const seatAsm="좌면 재질=탭 모재 가정";
  const pTxt = Db ? fmtCmp(pBear,0,[0.85*M.pG,M.pG])+" MPa" : "—";
  if(!Db) add("na","좌면 면압",HEAD[o.head].cone?"접시머리 원추 좌면 — 이 모델은 검토하지 않습니다":"좌면 형상 미정","—");
  else if(pRatio>1.0) add("bad","좌면 면압","한계 면압 "+M.pG+" MPa 초과 — 좌면이 함몰됩니다 ("+seatAsm+" · 실제 판재가 다르면 다시 보세요)",pTxt,"str",FIX.bear);
  else if(pRatio>0.85) add("warn","좌면 면압","한계 면압에 근접 ("+M.pG+" MPa · "+seatAsm+")",pTxt);
  else add("ok","좌면 면압","한계 "+M.pG+" MPa 이내 ("+seatAsm+")",pTxt);

  if(L.bk>0){
    /* 제거 시 볼트 파손 위험 */
    const rTxt = remRatio===null ? "—" : pctCmp(remRatio,[0.7,0.9,1.0]);
    if(remRatio===null) add("na","분해 난이도","걸 수 있는 축력이 0이라 파단 대비 비율을 낼 수 없습니다","—","svc");
    else if(remRatio>1.0) add("warn","분해 난이도","제거 토크가 볼트 파단 추정값을 넘습니다 — 저강도 등급(222)으로 바꾸거나 가열 분해를 전제하세요",rTxt,"svc");
    else if(remRatio>0.9) add("warn","분해 난이도","제거 토크가 볼트 파단 추정값에 근접 — 물림이 길수록 불리합니다. 222 검토 권장",rTxt,"svc");
    else if(remRatio>0.7) add("warn","분해 난이도","제거 토크가 파단 추정값의 70%를 넘습니다",rTxt,"svc");
    else add("ok","분해 난이도","표준 공구로 분해 가능",rTxt,"svc");

    /* 제조사 사이즈·재질 권장 범위 */
    if(L.red&&d<8)
      add("bad","고정제 등급 선정","적색 고강도는 M8 미만 금지 — 제거 시 볼트·나사산이 먼저 파손됩니다","M"+d,"str",FIX.lockG);
    else if(L.red&&M.alu)
      add("bad","고정제 등급 선정","알루미늄 탭에 적색 고강도 금지 — 제거하려면 250°C 가열이 필요하고 주물이 손상됩니다","알루미늄","str",FIX.lockG);
    else if(d>L.dmax)
      add("warn","고정제 등급 선정",L.label+"의 권장 상한은 M"+L.dmax+"입니다","M"+d);
    else if(d<L.dmin)
      add("warn","고정제 등급 선정",L.label+"의 권장 하한은 M"+L.dmin+" — 소경에는 222가 적합합니다","M"+d);
    else add("ok","고정제 등급 선정","권장 범위 M"+L.dmin+"~M"+L.dmax+" 이내","M"+d);

    /* 혐기성 경화 활성도 */
    if(M.act===0) add("bad","고정제 경화","혐기성 고정제는 금속 전용입니다. 수지 모재에는 경화하지 않습니다","불가","str",FIX.lockC);
    else if(M.act<1) add("warn","고정제 경화","비활성 모재 — 프라이머(SF 7471/7649) 없이는 경화가 느리고 강도가 절반 수준입니다","비활성");
    else add("ok","고정제 경화","활성 철계 모재 — 정상 경화","활성");

    /* 체결 조건 정합 */
    if(o.k==="dry"||o.k==="sus")
      add("warn","체결 조건 정합","고정제 도포 시 습윤 상태가 윤활로 작용합니다. 체결 조건을 '나사 고정제'로 바꾸세요",KF[o.k].label,"svc");
  }

  /* 하중은 볼트 한 개·접합면 한 개 기준이다. 조인트 전체 하중을 넣으면 볼트 수만큼 틀리므로
     항목 문구에 매번 적어 둔다 — 입력칸 라벨만으로는 결과를 볼 때 이미 잊는다. */
  const perBolt=" (볼트 1개 기준)";
  const ldR = Freq ? FservMin/Freq : null, ldTxt = ldR==null ? "—" : fmtCmp(ldR,2,[1.0,1.2])+"배";
  if(Freq===null) add("na","작용 하중 대비","볼트 1개가 받는 하중을 입력하면 필요 축력을 검토합니다","—");
  else if(ldR<1.0) add("bad","작용 하중 대비","최소 축력의 이완 후 잔존 "+Math.round(FservMin).toLocaleString()+" N < 필요 "+Math.round(Freq).toLocaleString()+" N — 축력 부족"+perBolt,ldTxt,"str",FIX.load);
  else if(ldR<1.2) add("warn","작용 하중 대비","최소 축력 기준으로 필요 축력을 겨우 만족"+perBolt,ldTxt);
  else add("ok","작용 하중 대비","필요 "+Math.round(Freq).toLocaleString()+" N 대비 충분 — 산포 하한 축력 기준"+perBolt,ldTxt);

  /* 하중계수 수준에서만 — 외력 분담분까지 더한 볼트 응력 (VDI 사용 상태, kτ 0.5) */
  if(usePhi&&sigRedB!=null){
    const r=sigRedB/C.sy, sTxt=pctCmp(r,[0.9,1.0]);
    if(r>1.0) add("bad","외력 포함 볼트 응력","잔존 축력 + 외력 분담 "+Math.round(Fsa).toLocaleString()+" N + 잔류 비틀림이 항복 초과",
        sTxt,"str",FIX.load);
    else if(r>0.9) add("warn","외력 포함 볼트 응력","항복에 근접 — 여유가 없습니다",sTxt);
    else add("ok","외력 포함 볼트 응력","외력 중 볼트 분담 "+Math.round(Fsa).toLocaleString()+" N (Φ "+(phi*100).toFixed(0)+"%) · 잔류 비틀림 포함",
        sTxt);
  }

  /* ── 종합 판정 ─────────────────────────────────────────── */
  /* Le를 기준선까지 올렸을 때 실제로 적합해지는지 직접 계산해 확인.
     좌면 면압은 뽑힘 하향 제한을 통해 Le에 간접 의존하므로 추정이 아니라 실측이 필요하다. */
  let okPossible=true;
  if(!_probe){
    const t=compute(Object.assign({},o,{Le:LeOk*1.002}),true);
    /* Le 기준선의 의미는 "구조적으로 적합해지는 지점"이다.
       정비성 항목은 Le로 해결되지 않으므로 판정에서 제외한다. */
    okPossible=!t.checks.some(c=>c.kind!=="svc"&&(c.lvl==="bad"||c.lvl==="warn"));
  }
  const nBad=checks.filter(c=>c.lvl==="bad").length;
  const nWarn=checks.filter(c=>c.lvl==="warn").length;
  let lvl,tag,txt;
  /* 볼트 길이만으로도 확정되는 NG(길이 부족)는 Le 미설정이어도 숨기지 않는다 */
  if(!hasLe&&!nBad){
    lvl="idle"; tag="물림 깊이를 맞추세요";
    txt = LeAssume==null ? "물릴 나사부가 없습니다"
        : reachCapped
        ? "볼트 길이로 물릴 수 있는 최대 "+LeAssume.toFixed(1)+" mm 가정"
          +(reachLimited?" · 토크를 그만큼 제한했습니다":" · 뽑힘 여유는 아직 남습니다")
        : "지금은 물림 "+LeAssume.toFixed(1)+" mm로 가정한 값 · 적합 기준은 "+LeOk.toFixed(1)+" mm";
  }else if(nBad){
    lvl="bad"; tag="설계 NG";
    txt=checks.filter(c=>c.lvl==="bad").map(c=>c.name).join(" · ")+" 부적합";
  }else if(nWarn){
    const w=checks.filter(c=>c.lvl==="warn");
    const strW=w.filter(c=>c.kind!=="svc");
    lvl="warn";
    tag = strW.length ? "주의" : "구조 적합 · 정비 주의";
    txt = w.map(c=>c.name).join(" · ")+" 확인 필요";
  }else{
    lvl="ok"; tag="적합";
    txt="검토 항목 전부 통과"+(breakMode==="head"?" · 머리 파단 지배":breakMode==="shank"?" · 볼트 목 파단 지배":"");
  }

  /* 결과 객체 R — render·drawSection·writeBasis·updateSlider가 읽는다. 단위: 힘 N, 토크 N·m,
     응력·면압 MPa, 길이 mm, 컴플라이언스 mm/N, 비율 0~1 */
  return{d,p,As,cls,C,H,M,K,mu,Klo,Khi,kf:F_,washer,washerSel,washerOn,washerIgnored,Fy,Fu,FuHead,Fwant,Fhead,Feff,Flo,Fhi,Fserv,FservMin,Freq,
         Fstrip,Ats,LeMin,LeOk,LeReach,LeAssume,LeShow,reachCapped,kInt,kExt,stripExt,stripK,tauU,FhiHead,breakMode,
         okPossible,threads,margin,limited,reachLimited,noReach,pend,hasLe,Le:o.Le,
         L,Tfric,Tadh,Trem,remRatio,adhBase,
         Trec,Tbreak,sigma,tau,tgf,sigEq,util,utilHi,Db,dLoad,DKm,SG,pBear,pRatio,pHW,
         headH,shortCs,Lu,Lk,Lbore,ls,lg,slv,shankOn,dS,dP,phi,Fz,
         embedCalc,embedCapped,embedUse,useEmbed,usePhi,turnDeg,Fsa,sigMax,sigRedB,len:o.len,
         checks,lvl,tag,txt,nBad,nWarn,thinRegime,loadType:o.loadType,load:o.load};
}

/* ══════════════════════════════════════════════════════════
   사양 문자열 파싱
   ══════════════════════════════════════════════════════════ */
/* 사양 문자열 → {d [mm], pitch [mm], len [mm] | null, head, headAssumed} 또는 {err: 안내 문구}
   받는 꼴: "M5-12", "M6 접시 20", "M8x1.25 저두 25", "M2,5-10"(소수점 쉼표), 머리 표기는 한·영 모두.
   호칭경·피치는 ISO 261 표(PITCH·FINE)에 있는 것만, 길이는 lenCapOf(d) 이하만 받는다. */
function parse(raw){
  /* 소수점 쉼표(M2,5 · M8x1,25)는 소수점으로 읽는다 — 그대로 두면 "M2,5-10"이 M2로,
     "M8x1,25"가 세목 M8×1로 조용히 바뀌어 계산됐다. 숫자 사이의 쉼표만 바꾼다. */
  let s=(raw||"").trim().toLowerCase().replace(/(\d),(\d)/g,"$1.$2").replace(/(\d)\s*mm\b/g,"$1").replace(/\s+/g," ");
  if(!s)return{err:"사양을 입력하세요."};
  const out={head:null};
  if(/sems|셈스|와셔일체/.test(s)){out.head="sems";s=s.replace(/sems|셈스|와셔일체/g," ");}
  if(/저두|low\s*head|lowhead|\blh\b/.test(s)){out.head="low";s=s.replace(/저두|low\s*head|lowhead|\blh\b/g," ");}
  else if(/접시|csk?|flat/.test(s)){out.head="cs";s=s.replace(/접시|csk?|flat/g," ");}
  else if(/버튼|button|btn/.test(s)){out.head="btn";s=s.replace(/버튼|button|btn/g," ");}
  s=s.replace(/[()]/g," ").replace(/수정|기준/g," ").replace(/\s+/g," ").trim();
  const m=s.match(/m\s*(\d+(?:\.\d+)?)/);
  if(!m)return{err:"호칭경을 찾을 수 없습니다. 예: M5-12"};
  out.d=parseFloat(m[1]);
  if(out.d<1.6||out.d>24)return{err:"M1.6 ~ M24 범위만 지원합니다."};
  /* 표에 없는 호칭경(M3.5·M7·M9 등)은 받지 않는다 — 피치·머리·와셔·너트 치수가 전부
     추정값이 되고, M3.5는 피치마저 0.5로 잡혀(ISO 261은 0.6) 틀린 숫자를 냈다. */
  if(!PITCH[out.d])return{err:"M"+out.d+" 호칭경은 지원하지 않습니다. 지원: M"+Object.keys(PITCH).map(Number).sort((a,b)=>a-b).join(" · M")};
  const rest=s.slice(m.index+m[0].length);
  const pm=rest.match(/^\s*[x×*]\s*(\d+(?:\.\d+)?)/);
  const coarse=PITCH[out.d], fine=FINE[out.d]||[];
  if(pm){
    const v=parseFloat(pm[1]);
    const ok=[coarse].concat(fine).find(x=>Math.abs(x-v)<1e-6);
    if(ok==null){
      /* 피치 자리에 큰 수가 오면 길이를 "×"로 적은 경우다(M5×12) — 그 사실을 알려준다 */
      const lenLike = v>2*coarse ? " 길이라면 M"+out.d+"-"+pm[1]+"처럼 '-'로 적으세요." : "";
      return{err:"M"+out.d+" 피치는 "+coarse+"(보통)"+(fine.length?" · "+fine.join(" · ")+"(세목)":"")
        +"만 지원합니다 (ISO 261)."+lenLike};
    }
    out.pitch=ok;
  }else out.pitch=coarse;
  const lm=rest.match(/[-–—]\s*(\d+(?:\.\d+)?)/)||rest.match(/\s(\d+(?:\.\d+)?)\s*$/);
  out.len=lm?parseFloat(lm[1]):null;
  /* 길이도 상한을 걸어야 한다 — 오타 한 자리가 물림 슬라이더 전체 축척을 망가뜨리고,
     터무니없이 긴 볼트는 뽑힘 여유를 무한히 키워 "적합"을 잘못 띄운다. */
  if(out.len!=null){
    const lmax=lenCapOf(out.d);
    if(out.len<=0)return{err:"길이는 0보다 커야 합니다."};
    if(out.len>lmax)return{err:"M"+out.d+" 길이는 "+lmax+"mm 이하만 지원합니다."};
  }
  /* 머리 가정은 문자열이 아니라 플래그로 남긴다 — 머리 버튼으로 직접 고르면 이 가정은
     더 이상 유효하지 않은데, assumed에 섞어 두면 렌더에서 그 사실을 가려낼 수 없어
     "저두"를 골라도 "표준 머리 가정" 칩이 계속 붙어 있었다. */
  if(!out.head){out.head="std";out.headAssumed=true;}
  return out;
}

/* ══════════════════════════════════════════════════════════
   사내 시험 데이터 — "실체결율에 따른 볼트강도별 파단토크 비교 시험" 시트 전체

   T   : 실제 파단 토크 [N·m] · 5회 평균. null이면 파단 시험을 하지 않은 행이다
   own : 사내 권장 체결 토크 [N·m] — 시트의 "산정된 체결력 × 0.90"
         (시트 컬럼 머리말은 SS400 기준 / S45C 기준으로 갈라 적혀 있지만 두 열의 비가
          전 행 정확히 0.90이라 재질 차이가 아니라 일괄 10% 감액으로 읽는다)
   len : 볼트 길이 · tap : 탭 깊이 · Le : 체결 길이
   mat:null = 재질 미상. 시트에 행별 재질 정보가 없습니다.
   ══════════════════════════════════════════════════════════ */
const MEAS_N=5;                       // 파단 토크는 5회 평균값
const MEAS=[
 {use:"Wing Tip Plate (A-seg)",  d:4, head:"cs",  len:10, tap:8.1, Le:7.5, own:3.6,  T:null, mat:null},
 {use:"Battery Bracket",         d:4, head:"std", len:12, tap:3,   Le:9.0, own:5.7,  T:null, mat:null},
 {use:"Battery Bracket",         d:4, head:"std", len:10, tap:7,   Le:7.0, own:5.7,  T:null, mat:null},
 {use:"Caster",                  d:4, head:"std", len:14, tap:10,  Le:10.0,own:5.7,  T:null, mat:null},
 {use:"Tension Block",           d:4, head:"std", len:20, tap:10,  Le:7.4, own:5.7,  T:10.50,mat:null},
 {use:"Rear Side Cover LED",     d:4, head:"cs",  len:10, tap:5,   Le:5.0, own:3.6,  T:6.59, mat:null},
 {use:"E-Box (Front)",           d:5, head:"std", len:10, tap:8,   Le:8.0, own:12.4, T:null, mat:null},
 {use:"E-Box (Front)",           d:5, head:"std", len:12, tap:12,  Le:12.0,own:12.4, T:null, mat:null},
 {use:"E-Box (Front)",           d:5, head:"std", len:12, tap:10,  Le:9.5, own:12.4, T:null, mat:null},
 {use:"Worm gear pully plate",   d:5, head:"std", len:12, tap:10,  Le:9.0, own:12.4, T:null, mat:null},
 {use:"Planet Reducer",          d:5, head:"std", len:15, tap:7,   Le:7.0, own:12.4, T:23.00,mat:null},
 {use:"Motor → Planet Reducer",  d:5, head:"std", len:20, tap:8,   Le:5.0, own:11.4, T:21.20,mat:null},
 {use:"Planet Reducer Pulley",   d:5, head:"std", len:45, tap:16,  Le:12.0,own:13.2, T:24.46,mat:null},
 {use:"Front/Rear Panel",        d:5, head:"cs",  len:6,  tap:2,   Le:2.0, own:3.1,  T:6.40, mat:null},
 {use:"Front/Rear Panel",        d:5, head:"cs",  len:14, tap:10,  Le:9.5, own:6.2,  T:null, mat:null},
 {use:"Worm gear pully plate",   d:5, head:"std", len:15, tap:12.5,Le:8.0, own:12.4, T:null, mat:null},
 {use:"Plate → Squal Nut",       d:6, head:"std", len:30, tap:8,   Le:8.0, own:22.6, T:41.78,mat:null},
 {use:"Front/Rear Driving Mod.", d:6, head:"cs",  len:20, tap:12,  Le:11.0,own:15.5, T:28.76,mat:null},
 {use:"Front/Rear Driving Mod.", d:6, head:"cs",  len:20, tap:5,   Le:5.0, own:15.5, T:28.64,mat:null},
 {use:"Worm Gear Top plate",     d:8, head:"low", len:12, tap:10,  Le:9.0, own:29.9, T:null, mat:null},
 {use:"Worm Gear Top plate",     d:8, head:"low", len:15, tap:15,  Le:12.0,own:29.9, T:null, mat:null},
 {use:"Fork Bar (A-seg)",        d:8, head:"std", len:16, tap:10,  Le:9.6, own:49.8, T:92.30,mat:null},
 {use:"Caster",                  d:8, head:"std", len:20, tap:8,   Le:7.0, own:45.8, T:84.90,mat:null},
 {use:"Worm Gear → Frame",       d:10,head:"low", len:20, tap:15,  Le:12.2,own:43.2, T:79.98,mat:null},
 {use:"전장박스 TAP",             d:3, head:"sems",len:6,  tap:2,   Le:2.0, own:0.9,  T:1.47, mat:"SPCC", cls:"A2-70", k:"sus"},
 {use:"전장박스 TAP",             d:4, head:"sems",len:10, tap:2,   Le:2.0, own:1.2,  T:2.04, mat:"SPCC", cls:"A2-70", k:"sus"}
];
/* 시트에 기록되지 않은 항목의 대체값 — 예상값에 그대로 들어가므로 화면에 표기한다.
   강도구분은 파단 하중을 1.5배까지 흔들고, 체결 조건은 K를 통해 토크에 직접 곱해진다. */
const MEAS_ASSUME={cls:"12.9",k:"dry"};
/* 예측값은 사용자 설정과 무관한 상수 — 최초 1회만 계산 */
const MEAS_PRED = MEAS.map(m=>{
  const base={d:m.d,pitch:PITCH[m.d],cls:m.cls||MEAS_ASSUME.cls,head:m.head,k:m.k||MEAS_ASSUME.k,
              washer:"none",preload:70,Le:m.Le,len:m.len,loadType:"none",load:0};
  /* 가정으로 채운 항목 목록 — 행마다 무엇이 기록되지 않았는지 보여주기 위해 남긴다 */
  const gaps=[];
  if(!m.mat)gaps.push("재질");
  if(!m.cls)gaps.push("강도구분 "+MEAS_ASSUME.cls);
  if(!m.k)  gaps.push("체결조건 μ"+KF[MEAS_ASSUME.k].mu);
  const dv=(pred)=>m.T!=null?(pred/m.T-1)*100:null;
  if(m.mat){
    const r=compute(Object.assign({},base,{mat:m.mat}));
    return {known:true, gaps, T:r.Tbreak, rec:r.Trec, lim:r.limited, dev:dv(r.Tbreak)};
  }
  const a=compute(Object.assign({},base,{mat:"S45C"}));
  const b=compute(Object.assign({},base,{mat:"SS400"}));
  const hi=a.Tbreak, lo=b.Tbreak;
  /* 물림이 넉넉하면 볼트가 먼저 파단하므로 모재를 몰라도 예상값이 같다.
     그런 행까지 "산출 불가"로 두면 쓸 수 있는 대조를 스스로 버리는 셈이다. */
  if(Math.abs(hi-lo) < hi*0.005)
    return {known:true, boltGov:true, gaps, T:hi, rec:a.Trec, lim:a.limited, dev:dv(hi)};
  return {known:false, gaps, hi, lo, rec:a.Trec, lim:a.limited};
});

/* ══════════════════════════════════════════════════════════
   상태 · 유틸
   ══════════════════════════════════════════════════════════ */
/* DOM 조회 단축 · 표시 포맷(f1/f2 소수 자리, f0 정수 + 천 단위 구분) */
const $=id=>document.getElementById(id);
const f1=n=>n.toFixed(1), f2=n=>n.toFixed(2);
const f0=n=>Math.round(n).toLocaleString();
/* 유효숫자 3자리 — 과잉 정밀도 방지 */
const sig3=n=>{ if(!isFinite(n))return"—";
  const a=Math.abs(n);
  return a>=100?n.toFixed(0):a>=10?n.toFixed(1):n.toFixed(2); };
/* innerHTML에 넣을 문자열을 HTML 이스케이프 — 사용처 이름 등 데이터 문자열이 마크업으로 읽히지 않게 */
const esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));

/* 앱 상태 S — 사용자 입력의 전부. render는 S만 보고 compute 입력을 만들고, saveState가 통째로 저장한다.
   spec 사양 문자열 · cls/head/mat/k/washer/lock 선택값(표의 키) · preload [%] · Le 물림 [mm]
   loadType/load 작용 하중 [N] · headAuto 머리를 문자열이 정하는지 · shank 비나사부 [mm] · slevel 해석 수준 */
/* matPicked는 탭 모재를 사용자가 직접 골랐는지 — 아니면 토크 아래에 "기본값으로 계산 중" 안내를 띄운다.
   이 키가 없는 예전 저장값의 S45C는 기본값일 수 있으므로 안내를 띄운다 */
const S={spec:"M5-12",cls:"12.9",head:"std",mat:"S45C",matPicked:false,k:"dry",washer:"none",lock:"none",
         kPrev:null,                 // 고정제를 골라 체결 조건이 자동으로 바뀌었을 때 돌아갈 원래 조건
         preload:70,Le:0,loadType:"none",load:0,headAuto:true,
         shank:0,slevel:"embed",     // shank 0 = 비나사부 미고려
         lenSlider:true,             // 볼트 길이도 슬라이더로 조절할지 (선택 · 기본 켜짐)
         grip:null};                 // 유지되는 체결 두께 — 길이를 바꾸면 물림이 이걸 기준으로 따라온다.
                                     // null = 아직 모름(길이 없이 Le만 맞춘 상태) → 길이가 생기면 Le에서 세운다
/* R: 마지막 compute 결과 · P: 마지막 parse 결과 (사양 오류면 R = null)
   last*: 직전에 그린 값 — 같으면 DOM을 다시 쓰지 않는 가드(드래그 중 비용 절감) */
let R=null,P=null,lastDigits="",lastLvl=null,lastIcon=null,lastChkKey=null;
let lePending=null;                  // 길이가 판재보다 짧아 보류 중인 {grip, Le} — 지우지 않고 기다린다

/* ── 상태 저장 ───────────────────────────────────────────
   현장에서 같은 체결부를 반복해 보는 도구다. 새로 고칠 때마다 M5-12·S45C로
   돌아가면 매번 다시 세팅해야 한다. 저장값은 표에서 사라졌을 수 있으니
   키 존재를 하나씩 확인하고 받는다 — 못 믿을 입력으로 취급한다. */
/* 나사 고정제를 바꾼다 — 고정제는 젖은 채로 조이므로 윤활로 작용한다(μ 0.14). 예전에는 고정제만 바뀌고
   체결 조건이 건식(μ 0.18)으로 남아 권장 토크가 약 25% 높게 나왔다(M5-10 12.9 S45C Le 5: 9.20 → 7.37 N·m).
   건식·스테인리스 건식일 때만 '나사 고정제'로 옮기고 원래 조건을 기억해 두었다가, 고정제를 빼면 되돌린다.
   오일·도금·몰리브덴은 μ가 이미 더 낮아(토크가 낮은 쪽) 그대로 둔다. 반환: 바뀐 체결 조건의 키 | null */
function pickLock(k){
  const was=S.k;
  S.lock=k;
  if(k!=="none"){
    if(S.k==="dry"||S.k==="sus"){S.kPrev=S.k;S.k="lock";}
  }else{
    if(S.kPrev&&S.k==="lock")S.k=S.kPrev;
    S.kPrev=null;
  }
  return S.k!==was?S.k:null;
}
/* 물림 깊이가 미설정이라 시작 물림(LE_START)으로 가정한 값을 보이는 상태 — 화면·복사·계산 근거·사내 대조가
   함께 보고 "가정값"임을 밝힌다. 물릴 나사부가 아예 없는 경우(noReach)는 토크 자체가 없으므로 여기에 들지 않는다. */
const leAssumed=()=>!!R&&!R.hasLe&&!R.noReach;
/* v2 — grip의 뜻이 바뀌었다(머리 밑 원통 구간 → 체결 두께 Lk). v1 값을 그대로 읽으면
   접시머리에서 물림이 머리 높이만큼 조용히 어긋나므로 키를 올려 새로 시작한다. */
const LS_KEY="torque-tak/v2";
const LS_OLD=["torque-tak/v1"];       // 뜻이 바뀌어 읽지 않는 옛 키 — 남겨 두면 저장소만 차지한다
let saveT=null;
/* 마지막으로 저장(또는 첫 렌더 직후 기준으로 기억)한 상태 문자열.
   열었다 아무것도 바꾸지 않고 닫으면 이 값과 같으므로 저장하지 않는다 — 포털 데이터 관리에 잡히지 않게. */
let lastSaved=null;
/* 상태 S를 localStorage에 저장 — 바뀐 것이 있을 때만. 사생활 모드 등에서 막히면 조용히 넘어간다 */
function saveState(){
  const v=JSON.stringify(S);
  if(v===lastSaved) return;
  try{localStorage.setItem(LS_KEY,v); lastSaved=v;}catch(e){}
}
/* 저장 디바운스 — 연속 입력 중에는 마지막 입력 0.4초 뒤에 한 번만 쓴다 */
function queueSave(){ clearTimeout(saveT); saveT=setTimeout(saveState,400); }
/* 저장값 복원 — 키마다 형식·범위·표 존재를 확인한 것만 S에 반영한다. 실패하면 기본값 그대로 */
function loadState(){
  try{LS_OLD.forEach(k=>localStorage.removeItem(k));}catch(e){}
  let raw=null;
  try{raw=localStorage.getItem(LS_KEY);}catch(e){return;}
  if(!raw)return;
  let o=null;
  try{o=JSON.parse(raw);}catch(e){return;}
  if(!o||typeof o!=="object")return;
  const pick=(k,tbl)=>{if(typeof o[k]==="string"&&Object.prototype.hasOwnProperty.call(tbl,o[k]))S[k]=o[k];};
  const num =(k,max)=>{const v=+o[k]; if(o[k]!=null&&isFinite(v)&&v>=0&&v<=max)S[k]=v;};
  if(typeof o.spec==="string"&&o.spec.length<=40)S.spec=o.spec;
  /* 강도구분은 화면 세그먼트에 있는 것만 — 표에만 있고 버튼이 없는 등급이 복원되면
     아무것도 선택되지 않은 채 그 등급으로 계산된다 */
  if(CLS_SEG.indexOf(o.cls)>=0)S.cls=o.cls;
  pick("head",HEAD); pick("mat",MAT); pick("k",KF);
  S.matPicked=o.matPicked===true||S.mat!=="S45C";
  pick("washer",WASHER); pick("lock",LOCK); pick("kPrev",KF);
  /* kPrev가 생기기 전 저장값은 고정제를 골라도 체결 조건이 건식으로 남아 있다 — 한 번 맞춰 준다.
     그 뒤에 사용자가 일부러 건식을 고른 저장값에는 kPrev 키가 있으므로 건드리지 않는다 */
  if(!("kPrev" in o)&&S.lock!=="none")pickLock(S.lock);
  if(PL_SEG.indexOf(+o.preload)>=0)S.preload=+o.preload;
  if(typeof o.slevel==="string"&&SLV_RANK[o.slevel]!=null)S.slevel=o.slevel;
  if(LOAD_SEG.some(x=>x.v===o.loadType))S.loadType=o.loadType;
  num("Le",400); num("grip",400); num("shank",400); num("load",1e7);
  /* 판재 두께 0은 체결부로 성립하지 않는다 — 예전 저장값의 grip 0은 "모름"으로 읽어야
     복원 직후 물림이 볼트 길이 전체로 튀지 않는다 */
  /* 단, 물림이 볼트 길이 전체인 저장값(슬라이더를 끝까지 민 상태)은 판재 0이 맞는 짝이다. 모름으로 바꾸면
     길이 안에 판재 자리가 없다고 보고 보류해, 다시 열었을 때 토크가 "—"로 비었다 */
  if(!(S.grip>0)){
    const p=parse(S.spec);
    S.grip=(!p.err&&p.len!=null&&S.Le>0&&Math.abs(p.len-S.Le)<0.01)?0:null;
  }
  S.headAuto = o.headAuto!==false;              // 키가 없으면 기본값(문자열을 따름)
  S.lenSlider= o.lenSlider!==false;
  if(S.loadType==="none")S.load=0;              // 해제 상태와 값이 어긋나지 않게
}

/* 검토 항목·종합 판정 아이콘 (lvl별 SVG) */
const IC={
  ok:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  warn:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M12 6v8M12 18.2v.2"/></svg>',
  bad:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  na:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M6 12h12"/></svg>',
  /* 판정에 들어가지 않는 정보 항목 (산포 상한 이용률) */
  info:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M12 11v7M12 6.2v.2"/></svg>'
};

/* ══════════════════════════════════════════════════════════
   렌더
   ══════════════════════════════════════════════════════════ */
/* 결과 영역을 비운다 — 사양 오류처럼 계산할 수 없을 때 */
function blankResult(){
  /* 이전 사양의 결과를 남기지 않는다 — R이 남아 있으면 화면은 "—"인데 복사 버튼은
     직전 사양의 토크를 복사하고, 분해 토크 카드·계산 근거가 옛 사양 값을 계속 보였다 */
  R=null;
  setState("idle"); $("digits").textContent="—"; lastDigits="";
  $("bandWrench").textContent=""; $("bandForce").textContent="";
  $("vTitle").textContent="사양 입력 필요"; $("vDesc").textContent="";
  $("vIcon").innerHTML=IC.na.replace("currentColor","#fff"); lastIcon=null;   // 직접 덮었으니 가드도 풀어둬야 복구된다
  ["sForce","sUtil","sBreak","leRead"].forEach(i=>$(i).textContent="—");
  $("draw").innerHTML=""; $("chkList").innerHTML=""; $("chkTags").innerHTML="";
  lastChkKey=null;                             // 목록을 비웠으니 가드도 풀어야 복구된다
  $("remCard").hidden=true; $("gripRow").hidden=true; $("leFit").hidden=true;
  $("lenWrap").hidden=true; $("leReset").hidden=true;
  $("leNote").textContent="사양을 바로잡으면 물림 검토가 다시 나옵니다";
  $("basis").innerHTML=""; $("measBody").innerHTML=""; $("measSumm").textContent="";
  $("measWarn").textContent=""; $("measCnt").textContent="—";
}

/* 화면 전체 갱신 — S → parse → 볼트 길이 우선 물림 유도 → compute → R → 각 영역.
   fast=true는 슬라이더 드래그 중 경로: 숫자·검토 목록·분해 토크·단면도·슬라이더만 갱신하고
   칩·세그먼트·계산 근거·실측 대조·저장은 건너뛴다(드래그가 끝나면 전체 render가 다시 돈다). */
function render(fast){
  P=parse(S.spec);
  const pr=$("parse");
  if(!fast){ pr.innerHTML=""; $("clearBtn").classList.toggle("show",S.spec.length>0); }

  if(P.err){
    $("err").textContent=P.err; $("err").hidden=false;
    if($("matPick"))$("matPick").hidden=true;
    blankResult();
    buildQuick(); return;
  }
  $("err").hidden=true;
  /* 머리 형상 — 문자열에 머리 표기가 있으면 그것을 따른다. 표기가 없으면 사용자가 시트·칩으로
     직접 고른 머리(headAuto=false)를 지킨다. 예전에는 입력칸을 한 글자만 고쳐도 머리가
     '표준'으로 돌아가 접시 M6 10.9가 10.7 → 18.6 N·m(+74%)로 조용히 바뀌었다. */
  if(!P.headAssumed){S.head=P.head;S.headAuto=true;}
  else if(S.headAuto)S.head="std";
  /* 탭 모재가 기본값 그대로면 그 사실을 토크 바로 아래에 띄운다 — 알루미늄 탭인데 안 바꾸면 토크가 높게 나온다.
     브라우저가 예전 index.html을 캐시에서 꺼내 새 app.js와 섞이면 이 버튼이 없다. 없다고 멈추면 앱 전체가
     먹통이 되므로(v2.0.8에서 그랬다) 있을 때만 쓴다 */
  const mp=$("matPick");
  if(mp){
    mp.hidden=S.matPicked;
    mp.innerHTML="<b>탭 모재 "+MAT[S.mat].label+" (기본값)</b>으로 계산 중 — 알루미늄 등 다른 재질이면 눌러서 바꾸세요";
  }
  /* 볼트 길이 우선 — 길이가 바뀌면 판재(체결 두께)는 그대로 두고 물림이 따라온다.
     길이 슬라이더·사양 직접 편집·머리 형상 변경이 전부 여기로 모인다.
     S.grip은 체결 두께 Lk(판재 두께)다. 접시는 카운터싱크가 판재 안에 들어가므로
     판재가 머리 높이보다 얇을 수는 없다 — 그게 grip의 바닥이다.
     성립하지 않는 길이(판재보다 짧음 — "M10-35"를 치는 도중의 "M10-3" 같은 자리)에서는
     맞춰 둔 Le·판재를 지우지 않고 이번 계산에서만 물림 없음으로 둔다. 예전에는 그 한 번에
     판재가 길이로 잘리고 Le가 0으로 지워졌고, Le만 맞춘 뒤 길이를 넣으면 판재 0으로 읽혀
     물림이 볼트 길이 전체로 튀었다(M5 A6061 Le 5 → "M5-20"에서 Le 20, 토크 2.6배). */
  let LeUse=S.Le; lePending=null;
  if(P.len!=null&&S.Le>0){
    const hh=headHOf(), cap=leCap();
    if(S.grip==null){                            // 판재를 아직 모른다 — 지금 Le에서 세운다
      /* 맞춘 Le가 이 길이 안에 들어가고 판재가 남을 때만 세운다. "M5-20"을 치는 도중의
         "M5-2"에서 세우면 판재 0으로 굳어 다음 글자에서 물림이 볼트 길이 전체가 된다 */
      const g=P.len-S.Le;
      if(S.Le<=cap+0.005&&g>0.005&&g>=hh-1e-9)S.grip=Math.round(g*100)/100;
    }
    let le=null;
    if(S.grip!=null){
      le=P.len-Math.max(S.grip,hh);
      if(le>cap)le=cap;                          // 나사부보다 깊게 물릴 수는 없다 — 넘치면 판재로 간다
    }
    if(le!=null&&le>0.005){
      S.Le=Math.round(le*100)/100;
      S.grip=Math.round((P.len-S.Le)*100)/100;
      LeUse=S.Le;
    }else{
      lePending={grip:S.grip,Le:S.Le};           // 길이가 성립하면 이 값으로 돌아온다
      LeUse=0;
    }
  }

  /* 보류 상태(lePending)는 "미설정"이 아니라 "물림 0"이다 — compute가 판재 두께 0을 가정해
     토크를 내지 않도록 pend로 함께 넘긴다 */
  R=compute({d:P.d,pitch:P.pitch,cls:S.cls,head:S.head,mat:S.mat,k:S.k,washer:S.washer,lock:S.lock,
             preload:S.preload,Le:LeUse,loadType:S.loadType,load:S.load,
             len:P.len,shank:S.shank,slevel:S.slevel,pend:lePending});

  if(!fast){
    /* 파싱 결과 칩 — 호칭경×피치, 유효단면적, 머리, 등급, 와셔, 길이, 머리 가정 여부 */
    const chip=(t,c)=>{const e=document.createElement("span");e.className="pill"+(c?" "+c:"");e.textContent=t;pr.appendChild(e);};
    chip("M"+P.d+" × P"+P.pitch,"b");
    chip("As "+f2(R.As)+" mm²");
    chip(R.H.label);
    chip(R.cls+(R.H.rl?" · 머리 감액":""),R.H.rl?"w":"");
    if(S.washer!=="none")chip("와셔 "+WASHER[S.washer].label+(R.washerIgnored?" · 무시됨":""),R.washerIgnored?"w":"");
    /* 비나사부를 넣으면 길이가 그립 계산에 실제로 쓰인다 */
    chip(P.len==null?"길이 미지정"
        :R.shankOn?"길이 "+P.len+" · 그립 "+R.Lk.toFixed(1)+" mm"
        :R.noReach||R.reachLimited?"길이 "+P.len+" · 토크 제한 중"
        :"길이 "+P.len+" · 토크 무관", R.shankOn?"b":R.noReach||R.reachLimited?"w":"mute");
    /* 머리 가정 칩은 그 가정이 아직 화면을 지배할 때만 — headAuto가 꺼져 있으면
       머리는 사용자가 직접 고른 것이므로 가정이 아니다 */
    if(P.headAssumed&&S.headAuto)chip("소켓헤드 기본","w");
  }

  /* 히어로 영역 — 판정 색, 권장 토크 숫자, 토크렌치 ±10% 범위, 산포 축력 범위, 판정 문구 */
  setState(R.lvl);
  /* 걸 수 있는 축력이 0이면 권장 토크라는 값이 없다 — 0.00을 띄우면 계산된 권장값으로 읽힌다 */
  if(leAssumed()&&R.Trec>0){
    setDigits(sig3(R.Trec));
    $("bandWrench").innerHTML="<b>물림 "+f1(R.LeShow)+" mm로 가정한 값입니다</b>";
    $("bandForce").textContent="아래 슬라이더로 실제 물림을 맞추면 확정됩니다";
  }else if(R.Trec>0){
    setDigits(sig3(R.Trec));
    $("bandWrench").innerHTML="토크렌치 ±10% → <b>"+sig3(R.Trec*.9)+" ~ "+sig3(R.Trec*1.1)+"</b> N·m";
    $("bandForce").innerHTML="실제 축력은 마찰 산포로 <b>"+f0(R.Flo)+" ~ "+f0(R.Fhi)+" N</b> 범위";
  }else{
    setDigits("—");
    $("bandWrench").innerHTML="<b>물릴 나사부가 없어 축력을 만들 수 없습니다</b>";
    $("bandForce").textContent=R.pend?"볼트 길이를 판재 두께보다 길게 맞추세요":"볼트 길이·비나사부를 먼저 맞추세요";
  }

  $("verdict").classList.toggle("idle",R.lvl==="idle");
  $("vTitle").textContent=R.tag;
  $("vDesc").textContent=R.txt;
  if(R.lvl!==lastIcon){                 // 아이콘은 판정이 바뀔 때만 다시 만든다
    lastIcon=R.lvl;
    $("vIcon").innerHTML=R.lvl==="ok"?IC.ok:R.lvl==="bad"?IC.bad:R.lvl==="warn"?IC.warn
      :'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5.5v13M6.5 13l5.5 5.5L17.5 13"/></svg>';
    $("vIcon").querySelectorAll("path").forEach(p=>p.setAttribute("stroke","#fff"));
  }

  /* 통계 3칸 — 달성 축력 [N] · 항복 이용률 [%] · 예상 파단 토크 [N·m] */
  $("sForce").innerHTML=f0(R.Feff)+'<small>N</small>';
  $("sUtil").innerHTML=pctCmp(R.util,[0.90,1.0]).replace("%","")+'<small>%</small>';
  /* 물릴 나사부가 없으면 파단 토크도 없다 — 권장 토크와 같이 "—"로 둔다 (0.00은 계산값으로 읽힌다) */
  $("sBreak").innerHTML=(R.Tbreak>0?sig3(R.Tbreak):"—")+'<small>N·m</small>';

  /* 볼트 길이 슬라이더는 선택 — 켰을 때만 두 줄짜리 레이아웃이 된다 */
  const lo=lenOn();
  $("lenWrap").hidden=!lo;
  $("lenTgl").textContent=lo?"볼트 길이 슬라이더 끄기":"볼트 길이도 슬라이더로 조절";
  if(lo){
    $("lenRead").textContent=P.len!=null?P.len+" mm":"사양에 길이 없음";
    $("leRead2").textContent=R.hasLe?f1(R.Le)+" mm":R.noReach?"미설정":f1(R.LeShow)+" mm (가정)";
  }
  /* 체결 두께는 언제나 유도값 — "길이 12인데 물림 6.2"의 나머지가 어디 갔는지 보여준다 */
  $("gripRow").hidden=R.Lk==null;
  if(R.Lk!=null)$("gripRead").textContent=f1(Math.max(0,R.Lk))+" mm";
  /* 비나사부에 맞춘 물림 제안 — 이미 그 값이면 띄우지 않는다 */
  const fit=leFit(), showFit=fit!=null&&Math.abs(fit-S.Le)>0.05;
  $("leFit").hidden=!showFit;
  if(showFit)$("leFit").innerHTML="판재 두께를 비나사부 "+f1(S.shank)
    +" mm에 맞추면 물림은 <b>"+f1(fit)+" mm</b> — 눌러서 적용";
  $("leRead").textContent=R.hasLe?f1(R.Le)+" mm · Le/d "+f2(R.Le/R.d):R.noReach?"미설정":f1(R.LeShow)+" mm (가정)";
  const cap=leCap(), atCap=isFinite(cap)&&R.hasLe&&S.Le>=cap-0.05;
  $("leNote").textContent =
      lePending     ? (lePending.grip!=null
                        ? "볼트 길이 "+P.len+" mm가 판재 두께 "+f1(lePending.grip)+" mm를 넘지 못해 물림이 없습니다 — "
                          +"맞춰 둔 물림 "+f1(lePending.Le)+" mm는 길이를 늘리면 돌아옵니다"
                        : "볼트 길이 "+P.len+" mm로는 맞춰 둔 물림 "+f1(lePending.Le)+" mm가 성립하지 않습니다 — 길이를 확인하세요")
    : !R.okPossible ? "다른 검토 항목이 막고 있어 Le만으로는 적합해지지 않습니다"
    : atCap         ? (S.shank>0
                        ? "비나사부 "+f1(S.shank)+" + 불완전 나사 "+f1(2*R.p)+" mm — 물림은 "+f1(cap)+" mm까지입니다"
                        : "볼트 길이 "+P.len+" mm 안에서 물림은 "+f1(cap)+" mm까지입니다")
    : R.hasLe       ? R.threads.toFixed(1)+"산 물림 · 최소 "+f1(R.LeMin)+" / 적합 "+f1(R.LeOk)+" mm"
    : R.reachCapped ? "이 볼트 길이로는 최대 "+f1(R.LeShow)+" mm까지 물립니다 — 밀어서 실제 물림을 맞추세요"
    : R.LeAssume!=null
                    ? f1(R.LeShow)+" mm(호칭경만큼)로 가정 중 — 밀어서 실제 물림을 맞추세요"
    :                 "밀어서 실제 물림 길이를 맞추세요";
  $("leReset").hidden=!R.hasLe&&!lePending;

  renderChecks(); renderRemoval();
  /* 트랙 폭은 캐시를 쓴다. clientWidth를 읽으면 레이아웃이 강제 재계산되고, 이 문서에서는
     그 한 번이 전체 렌더의 60%였다(7.3ms 중 4.4ms). 폭이 바뀔 수 있는 때 —
     리사이즈·슬라이더 펼침·최초 렌더 — 에만 measure=true로 부른다. */
  updateSlider(false); drawSection();
  if(fast) return;                      // 드래그 중에는 여기서 종료
  buildQuick(); buildSegs(); ensureChipVisible();
  showRows();
  writeBasis(); fillMeas();
  queueSave();
}

/* 체결 조건 행의 현재 값과 선택 입력(하중·비나사부) 블록 */
function showRows(){
  $("vMat").textContent=MAT[S.mat].label+(S.matPicked?"":" (기본값)");
  $("vHead").textContent=HEAD[S.head].label;
  $("vK").textContent=KF[S.k].label;
  $("vWasher").textContent=WASHER[S.washer].label;
  $("vLock").textContent=LOCK[S.lock].label;
  $("loadClr").hidden=S.loadType==="none";
  updateShankUI();
}

/* 비나사부 블록 — 입력이 있을 때만 해석 수준을 노출하고, 왜 못 쓰는지도 알려준다 */
function updateShankUI(){
  const on=S.shank>0;
  const was=$("slvWrap").hidden;
  $("shankClr").hidden=!on;
  $("slvWrap").hidden=!on;
  if(!on)return;
  /* 숨은 동안은 폭이 0이라 인디케이터가 못 잡힌다 — 펼친 직후 다시 재보정 */
  if(was){segsStale(["segSlv"]);buildSegs();}
  const desc=SLV_SEG.find(o=>o.v===S.slevel);
  let note=desc?desc.desc:"";
  if(R){
    if(R.len==null) note="볼트 길이를 입력해야 체결 두께를 알 수 있습니다 — 예: M5-12";
    else if(!R.hasLe) note="물림 깊이 Le를 설정해야 체결 두께를 알 수 있습니다";
    else if(!R.shankOn) note="볼트 원통부가 판재 안에 남는 구간이 0입니다 — 비나사부가 들어갈 자리가 없습니다"
      +(R.H.cone?" (접시는 카운터싱크가 그 자리를 먼저 씁니다)":"");
    else if(SLV_RANK[S.slevel]>=1&&!R.useEmbed) note="이 형상에서는 부재 강성을 구할 수 없습니다 — 기하 검사만 적용됩니다";
    else if(R.useEmbed){
      note=desc.desc+" · 현재 이완 손실 "+(R.embedUse*100).toFixed(1)+"%"
          +(R.embedCapped?" — 모델 상한 50%에 걸렸습니다":" (고정값 10% 대신)");
      /* 접시는 좌면 면압을 못 구하면서 강성은 구한다 — 그 가정을 여기서도 밝힌다 */
      if(R.H.cone)note+=" · 접시는 하중 도입 지름을 이론 머리 지름 2.24d로 가정";
    }
  }
  $("slvDesc").textContent=note;
}

/* 판정 단계(ok·warn·bad·idle)에 맞춰 색 토큰 --st / --st-tint를 바꾼다 — 숫자·판정 띠·슬라이더가 이 색을 쓴다 */
function setState(lvl){
  /* :root 커스텀 프로퍼티를 건드리면 이걸 쓰는 문서 전체가 스타일 재계산에 들어간다.
     드래그 중에는 판정이 그대로인 프레임이 대부분이라 바뀔 때만 쓴다. */
  if(lvl===lastLvl)return;
  lastLvl=lvl;
  const map={ok:["var(--ok)","var(--ok-tint)"],warn:["var(--warn)","var(--warn-tint)"],
             bad:["var(--ng)","var(--ng-tint)"],idle:["var(--ink)","var(--surface-2)"]};
  const [c,t]=map[lvl]||map.idle;
  document.documentElement.style.setProperty("--st",c);
  document.documentElement.style.setProperty("--st-tint",t);
}

/* 권장 토크 숫자를 글자별 span으로 그린다 — 바뀐 자리만 굴러 올라오는 애니메이션(roll) */
function setDigits(str){
  const el=$("digits");
  if(str===lastDigits)return;
  const prev=lastDigits; lastDigits=str; el.innerHTML="";
  for(let i=0;i<str.length;i++){
    const s=document.createElement("span");
    s.textContent=str[i];
    if(str[i]===".")s.className="pt";
    if(prev[i]!==str[i])s.classList.add("roll");
    el.appendChild(s);
  }
}

/* 분해 시 필요 토크 카드 — 나사 고정제를 골랐을 때만 보인다.
   Trem = 체결 마찰분 Tfric + 고정제 저항분 Tadh [N·m], 막대는 예상 파단 토크 대비 비율(90% 눈금) */
function renderRemoval(){
  const card=$("remCard");
  if(!R||!R.Trem||R.remRatio==null){card.hidden=true;return;}
  card.hidden=false;
  const L=R.L;
  $("remGrade").textContent=L.label+" · "+(L.red?"고강도":Math.max(L.bk,L.pv)>=12?"중강도":"저강도");
  $("remGrade").className="rem-tag"+(L.red?" red":" blue");
  $("remVal").textContent=sig3(R.Trem);
  $("remRange").textContent="산포 감안 "+sig3(R.Trem*0.7)+" ~ "+sig3(R.Trem*1.3)+" N·m · 체결 토크의 "
    +(R.Trem/R.Trec).toFixed(2)+"배";
  $("remFric").textContent=sig3(R.Tfric);
  $("remAdh").textContent=sig3(R.Tadh);
  const r=R.remRatio, bar=$("remBar");
  bar.style.width=Math.min(100,r*100)+"%";
  bar.className=r>0.9?"b":r>0.7?"w":"";
  $("remMark").style.left="90%";
  const foot=$("remFoot");
  if(r>0.9){
    foot.className="rem-foot bad";
    foot.innerHTML="볼트 예상 파단 <b>"+sig3(R.Tbreak)+" N·m</b>의 "+pctCmp(r,[0.7,0.9,1.0]).replace("%","")
      +"% — 공구로 풀면 볼트가 먼저 부러집니다."+(L.red?" 250°C 가열 분해를 전제하세요.":"");
  }else if(r>0.7){
    foot.className="rem-foot warn";
    foot.innerHTML="볼트 예상 파단 <b>"+sig3(R.Tbreak)+" N·m</b>의 "+pctCmp(r,[0.7,0.9,1.0]).replace("%","")+"% — 여유가 크지 않습니다.";
  }else{
    foot.className="rem-foot";
    foot.innerHTML="볼트 예상 파단 <b>"+sig3(R.Tbreak)+" N·m</b>의 "+pctCmp(r,[0.7,0.9,1.0]).replace("%","")+"% — 표준 공구로 분해 가능."
      +(R.M.act<1?" 단, 비활성 모재라 실제 강도는 더 낮을 수 있습니다.":"");
  }
  if(R.d<6) foot.innerHTML+=' <span style="color:var(--ink-3)">M6 미만은 TDS 실측 구간 밖이라 외삽값입니다.</span>';
  /* 271·272·290은 프리베일링 토크가 이탈 토크보다 커서 그쪽을 쓴다 — 라벨만 보고
     "이탈 토크"로 읽으면 TDS 값과 대조가 안 맞는다 */
  if(R.adhBase==="pv")
    foot.innerHTML+=' <span style="color:var(--ink-3)">'+L.label+'은 프리베일링 토크 '+L.pv
      +' N·m가 이탈 '+L.bk+'보다 커서 큰 쪽으로 잡았습니다.</span>';
  foot.innerHTML+=srcTag("tds","iso4032","own");
}

/* 검토 항목 목록과 상단 개수 배지(NG·주의·적합)를 그린다. NG 항목에는 대응 방법(FIX)을 펼친다 */
function renderChecks(){
  /* 드래그 중에는 검토 결과가 그대로인 프레임이 대부분이다. 목록 전체를 다시 만드는
     비용이 프레임 예산에서 가장 크므로 내용이 바뀔 때만 다시 만든다. */
  const key=R.checks.map(c=>c.lvl+""+c.name+""+c.val+""+c.detail).join("");
  if(key===lastChkKey)return;
  lastChkKey=key;
  const list=$("chkList"), tags=$("chkTags");
  list.innerHTML=""; tags.innerHTML="";
  const n={ok:0,warn:0,bad:0,na:0,info:0};
  /* 같은 대응 묶음을 여러 항목이 공유하면(뽑힘·나사산 수) 첫 항목에만 펼친다 */
  const shownFix=new Set();
  R.checks.forEach(c=>{
    n[c.lvl]++;
    const el=document.createElement("div");
    el.className="chk chk-"+c.lvl;
    /* 대응 방법은 설계 NG일 때만 — 주의 단계까지 펼치면 목록이 읽히지 않는다 */
    let fix="";
    if(c.lvl==="bad"&&c.fix&&!shownFix.has(c.fix)){
      shownFix.add(c.fix);
      fix=`<div class="chk-fix"><em>이렇게 대응하세요</em><ol>`
        +c.fix.map(t=>`<li>${esc(t)}</li>`).join("")+`</ol></div>`;
    }
    el.innerHTML=`<span class="chk-ic">${IC[c.lvl]}</span>
      <div class="chk-t"><b>${esc(c.name)}</b><span>${esc(c.detail)}</span>${fix}</div>
      <span class="chk-v">${esc(c.val)}</span>`;
    list.appendChild(el);
  });
  const t=(cls,txt)=>{const e=document.createElement("span");e.className="ctag "+cls;e.textContent=txt;tags.appendChild(e);};
  if(n.bad)t("bad",n.bad+" NG");
  if(n.warn)t("warn",n.warn+" 주의");
  if(n.ok)t("ok",n.ok+" 적합");
}

/* ══════════════════════════════════════════════════════════
   퀵칩 · 세그먼트
   ══════════════════════════════════════════════════════════ */
/* 호칭경·머리 퀵칩 — 최초 1회 버튼을 만들고, 이후 호출은 선택(on) 표시만 바꾼다.
   호칭경 칩은 길이·머리 표기를 유지한 채 사양 문자열을 다시 쓰고, 머리 칩은 pickHead로 간다 */
function buildQuick(){
  const q=$("quick");
  if(q.dataset.built==="1"){
    q.querySelectorAll("[data-d]").forEach(b=>b.classList.toggle("on",P&&!P.err&&+b.dataset.d===P.d));
    q.querySelectorAll("[data-h]").forEach(b=>b.classList.toggle("on",b.dataset.h===S.head));
    return;
  }
  q.innerHTML="";
  SIZES.forEach(d=>{
    const b=document.createElement("button");
    b.className="qchip"; b.dataset.d=d; b.textContent="M"+d;
    b.onclick=()=>{const len=P&&P.len!=null?"-"+P.len:"";
      const h=S.head!=="std"?" "+HEAD[S.head].label.replace(" CS",""):"";
      S.spec="M"+d+h+len; $("spec").value=S.spec; S.headAuto=true; render();};
    q.appendChild(b);
  });
  const dv=document.createElement("div"); dv.className="qdiv"; q.appendChild(dv);
  Object.keys(HEAD).forEach(h=>{
    const b=document.createElement("button");
    b.className="qchip"; b.dataset.h=h; b.textContent=HEAD[h].label;
    b.onclick=()=>{pickHead(h);render();};
    q.appendChild(b);
  });
  q.dataset.built="1";
  buildQuick();          // 클래스 토글만 하는 경로로 다시 들어간다
  updateQuickNav();      // 칩 폭이 확정된 직후 한 번만 — 이후로는 스크롤·리사이즈에서만 잰다
}

/* 가로 스크롤 상태 → 페이드·화살표 노출 제어 */
function updateQuickNav(){
  const q=$("quick"), w=$("quickWrap");
  if(!q||!w)return;
  const slack=q.scrollWidth-q.clientWidth;
  w.classList.toggle("can-l",slack>2 && q.scrollLeft>2);
  w.classList.toggle("can-r",slack>2 && q.scrollLeft<slack-2);
}
/* 선택된 칩이 잘려 있으면 보이는 위치로 (페이지 스크롤 건드리지 않음).
   호칭경이 바뀔 때만 — 그대로면 offsetLeft를 읽지 않고, 사용자가 손으로 옮긴
   스크롤 위치를 렌더마다 되돌리지도 않는다. */
let lastChipD=null, chipRAF=null;
function ensureChipVisible(){
  const q=$("quick"); if(!q)return;
  const el=q.querySelector(".qchip.on[data-d]"); if(!el)return;
  if(el.dataset.d===lastChipD)return;
  lastChipD=el.dataset.d;
  /* 읽기를 프레임 뒤로 — 그 시점에는 브라우저가 레이아웃을 이미 끝내 놓아 공짜다 */
  if(chipRAF)cancelAnimationFrame(chipRAF);
  chipRAF=requestAnimationFrame(()=>{chipRAF=null;scrollChipIntoView();});
}
function scrollChipIntoView(){
  const q=$("quick"); if(!q)return;
  const el=q.querySelector(".qchip.on[data-d]"); if(!el)return;
  const l=el.offsetLeft, r=l+el.offsetWidth, pad=46;
  if(l<q.scrollLeft+pad) q.scrollTo({left:Math.max(0,l-pad),behavior:"smooth"});
  else if(r>q.scrollLeft+q.clientWidth-pad) q.scrollTo({left:r-q.clientWidth+pad,behavior:"smooth"});
}
/* 퀵칩 줄 좌우 화살표 — 보이는 폭의 70%씩 스크롤, 스크롤할 때마다 페이드·화살표 노출을 갱신 */
(function quickNav(){
  const q=$("quick");
  const step=dir=>{
    const d=Math.max(120,q.clientWidth*0.7);
    q.scrollTo({left:q.scrollLeft+dir*d,behavior:"smooth"});
  };
  $("qPrev").onclick=()=>step(-1);
  $("qNext").onclick=()=>step(1);
  q.addEventListener("scroll",updateQuickNav,{passive:true});
})();

/* 세그먼트 4종을 현재 상태로 맞춘다 — 강도구분 · 목표 축력 · 하중 종류 · 해석 수준(비나사부 입력 시) */
function buildSegs(){
  seg("segCls","indCls",CLS_SEG,S.cls,v=>CLS[v].label,v=>{S.cls=v;render();});
  seg("segPl","indPl",PL_SEG,S.preload,v=>v+"%",v=>{S.preload=+v;render();});
  seg("segLoad","indLoad",LOAD_SEG.map(o=>o.v),S.loadType,
      v=>LOAD_SEG.find(o=>o.v===v).label,
      v=>{S.loadType=v; if(v==="none"){S.load=0;$("load").value="";numErr("loadErr",true);} render();});
  /* 숨어 있으면 폭이 0이라 위치를 못 잡는다 — 펼칠 때 updateShankUI가 다시 부른다 */
  if(!$("slvWrap").hidden)
    seg("segSlv","indSlv",SLV_SEG.map(o=>o.v),S.slevel,
        v=>SLV_SEG.find(o=>o.v===v).label,
        v=>{S.slevel=v;render();});
}
/* 세그먼트 컨트롤 하나 — 최초 호출에 버튼을 만들고(cb = 선택 시 호출), 이후에는 선택 표시와
   흰 인디케이터(indId)의 위치·폭만 옮긴다. items 값은 문자열로 비교한다 */
function seg(id,indId,items,cur,lbl,cb){
  const el=$(id);
  if(el.dataset.built!=="1"){
    items.forEach(v=>{
      const b=document.createElement("button");
      b.textContent=lbl(v); b.dataset.v=v;
      b.onclick=()=>cb(v);
      el.appendChild(b);
    });
    el.dataset.built="1";
  }
  const btns=[...el.querySelectorAll("button")];
  let idx=-1;
  btns.forEach((b,i)=>{
    const on=String(items[i])===String(cur);
    if(on)idx=i;
    b.classList.toggle("on",on);
  });
  if(idx<0)return;
  /* 버튼 위치를 캐시한다. offsetLeft를 읽으면 직전 쓰기 때문에 레이아웃이 그 자리에서
     다시 계산되고, 이 문서에서는 그 한 번이 8ms였다. .on은 색만 바꾸고 버튼은
     flex:1 + border-box라 폭이 고정이므로 한 번 재두면 계속 쓸 수 있다.
     폭이 바뀔 수 있는 때(리사이즈·펼침)에만 segsStale()로 버린다. */
  let g=SEGGEO[id];
  if(!g) g=SEGGEO[id]=btns.map(b=>[b.offsetLeft,b.offsetWidth]);
  const ind=$(indId);
  ind.style.left=g[idx][0]+"px"; ind.style.width=g[idx][1]+"px";
}
/* 세그먼트별 버튼 [offsetLeft, offsetWidth] 캐시 [px] — seg()가 채우고 segsStale()이 버린다 */
const SEGGEO={};
/* 폭이 바뀌었을 수 있으니 캐시를 버린다 */
function segsStale(ids){ (ids||Object.keys(SEGGEO)).forEach(id=>{delete SEGGEO[id];}); }

/* ══════════════════════════════════════════════════════════
   단면도
   ══════════════════════════════════════════════════════════ */
/* SVG 속성에는 var()를 쓸 수 없어 CSS 토큰과 같은 값을 여기 한 번만 적어 둔다.
   styles.css의 --ink-3 / --ng / --warn / --ok 를 바꾸면 여기도 함께 바꿔야 한다. */
const DC={ink3:"#64738A", dim:"#5E7290", ng:"#C42317", warn:"#A25F00", ok:"#0A7A50"};
/* 체결부 단면도 SVG(viewBox 340×200) — 클램프 판·탭 모재·볼트·와셔·머리, 물린 나사산 점(최대 26개),
   뽑힘·좌면 압괴 표시, 비나사부 콜아웃, 물림·볼트 길이 치수선. 그림은 실제 축척이 아니다
   (아래 "가로 축척" 설명) — 치수는 숫자로 읽고 판정은 검토 항목이 한다 */
function drawSection(){
  if(!R){$("draw").innerHTML="";return;}
  const W=340,cy=88;
  const plateL=52;
  const rMaj=Math.max(8,Math.min(17,6+R.d*0.9));
  const cap=rMaj*1.45, bh=Math.max(30,rMaj+13);
  /* 접시머리에는 와셔를 그리지 않는다 — 계산에서 무시한 것을 그림으로 되살리면 안 된다 */
  const wOn=R.washerOn;
  const wThk=wOn?5:0;
  const wRad=wOn?Math.min(bh-2,Math.max(cap*1.25,rMaj*WASHER[R.washer].dhr*0.55)):0;
  const hw=R.H.cone?0:(S.head==="low"?9:16);
  const headR=plateL-wThk;                     // 머리 우측 끝
  const Le=R.LeShow;                           // 미설정이면 길이로 제한된 가정값
  const idle=!R.hasLe;

  /* ── 가로 축척 ────────────────────────────────────────
     볼트 길이 = 체결 두께 + 물림이므로 "부재 박스 고정 + 물림 폭이 Le에 비례 +
     볼트 길이 일정"은 동시에 성립하지 않는다. 셋 중 물림 폭을 포기한 배치다.
     · 두 부재 박스는 고정 — 값을 바꿔도 자리를 옮기지 않는다.
     · 물림 구간 폭은 Le와 무관하다. Le는 나사산 갯수와 숫자로 읽는다.
       (나사산 간격이 좁아지면 깊게 물린 것 — 갯수 = Le/피치)
     · 볼트 길이를 바꾸면 머리는 그대로 두고 나사부 박스와 볼트가 오른쪽으로 자란다.
     길이를 화면 폭에 그대로 비례시키면 짧은 볼트가 너무 작아져 나사산이 안 보이므로,
     기본 60px에 1mm당 3.2px를 더하는 식으로 압축했다(상한 248px). */
  const pw=33, pR=plateL+pw;                   // 나사산 없는 가공물 — 고정 폭
  const blkL=pR;                               // 나사부 박스 왼쪽 — 맞붙여 고정
  const prop=R.Lu!=null&&R.Lu>0;
  const span=prop?Math.max(60,Math.min(248,60+R.Lu*3.2)):248;
  const boltEnd=headR+span;                    // 볼트 끝 — 머리 고정, 끝이 늘어난다
  const eng=boltEnd-blkL;                      // 물림 구간 — 볼트 길이만의 함수
  const blkR=Math.min(W-6,boltEnd+34);         // 나사부 박스 오른쪽 — 볼트 끝보다 조금 더
  const col=idle?DC.ink3:R.lvl==="bad"?DC.ng:R.lvl==="warn"?DC.warn:DC.ok;
  const g=[]; const N=(x,y)=>x.toFixed(1)+","+y.toFixed(1);

  /* ── 부재 ──────────────────────────────────────────────
     비나사부는 값이 바뀌어도 그림이 움직이지 않는다. 박스·점선·치수선은 전부 고정
     위치이고 숫자만 바뀐다. 값에 비례해 도형을 늘렸다 줄이면 정작 봐야 할 물림
     깊이가 묻히고, 입력할 때마다 화면이 요동친다. 실제 치수 검토는 검토 항목이 한다. */
  /* 나사산 있는 가공물 (탭 모재) */
  g.push(`<rect x="${blkL}" y="${cy-bh}" width="${blkR-blkL}" height="${bh*2}" rx="8" fill="#E9EEF4"/>`);
  g.push(`<rect x="${blkL}" y="${cy-rMaj-2}" width="${eng+14}" height="${rMaj*2+4}" rx="3" fill="#F8FAFB"/>`);
  /* 나사산 없는 가공물 (클램프 판) */
  g.push(`<rect x="${plateL}" y="${cy-bh}" width="${pw}" height="${bh*2}" rx="6" fill="#DFE6EF"/>`);
  g.push(`<rect x="${plateL}" y="${cy-rMaj-2.5}" width="${pw}" height="${rMaj*2+5}" fill="#F8FAFB"/>`);
  /* 볼트 몸통 */
  g.push(`<rect x="${headR}" y="${cy-rMaj}" width="${blkL-headR+eng}" height="${rMaj*2}" rx="2.5" fill="#BCCDE6"/>`);
  if(R.shankOn){
    /* 비나사부 — 값에 비례해 늘리지 않는 짧은 고정 폭 콜아웃에 숫자만 얹는다.
       부재 박스는 그립을 채우므로 거기에 맞추면 5mm짜리 치수가 그립 전체를 덮어
       길이를 잘못 읽게 된다. 그래서 치수는 박스와 따로 둔다.
       간섭이면 색과 꼬리말만 바뀌고 도형은 그대로다. */
    const dimR=plateL+Math.min(33,pw);
    const impossible=R.Lu!=null&&R.ls>=R.Lu, over=R.Lbore!=null&&(R.ls+2*R.p)>R.Lbore;
    const c2=(over||impossible)?DC.ng:DC.dim;
    const uy=cy-bh-24;                           // 좌면 압괴 경고(cy-bh-6)보다 위
    g.push(`<path d="M${N(headR,uy-4)} L${N(headR,uy+4)} M${N(dimR,uy-4)} L${N(dimR,uy+4)}" stroke="${c2}" stroke-width="1.3" stroke-linecap="round"/>`);
    g.push(`<line x1="${headR}" y1="${uy}" x2="${dimR}" y2="${uy}" stroke="${c2}" stroke-width="1.4" stroke-linecap="round"/>`);
    g.push(`<text x="${((headR+dimR)/2).toFixed(1)}" y="${uy-6}" text-anchor="middle" font-size="10" font-weight="700" fill="${c2}">`
      +`비나사부 ${f1(R.ls)}${impossible?" — 길이 초과":over?" — 샹크 간섭":""}</text>`);
  }
  /* 와셔 */
  if(wOn) g.push(`<rect x="${plateL-wThk}" y="${cy-wRad}" width="${wThk}" height="${wRad*2}" rx="1.5" fill="#8FA6C4"/>`);
  /* 머리 */
  if(R.H.cone)
    g.push(`<polygon points="${N(headR-20,cy-cap)} ${N(headR,cy-rMaj)} ${N(headR,cy+rMaj)} ${N(headR-20,cy+cap)}" fill="#2B3A57"/>`);
  else
    g.push(`<rect x="${headR-hw}" y="${cy-cap}" width="${hw}" height="${cap*2}" rx="2.5" fill="#2B3A57"/>`);

  /* 물린 나사산 — 그릴 수 있는 점은 26개까지지만 라벨은 실제 산수를 쓴다.
     예전에는 라벨도 26에서 잘려 검토 항목이 "40.0산"인데 그림은 "26산"이라고 말했다.
     잘렸을 때는 가운데 한 칸을 비워 생략을 눈으로도 알린다. */
  /* 물릴 나사부가 없으면(noReach) 나사산을 그리지 않는다 — 예전에는 Le 0에서도 "1산 물림"이 찍혔다 */
  const none=R.noReach&&!R.hasLe;
  const nTrue=none?0:Math.max(1,Math.round(Le/R.p));
  const n=Math.min(26,nTrue), cut=nTrue>n, skip=cut?Math.floor(n/2):-1;
  const step=eng/Math.max(1,n), rr=Math.max(1.6,Math.min(2.7,step*0.24));
  for(let i=0;i<n;i++){
    if(i===skip)continue;
    const x=blkL+i*step+step*.5;
    g.push(`<circle cx="${x.toFixed(1)}" cy="${cy-rMaj}" r="${rr.toFixed(1)}" fill="${col}"/>`);
    g.push(`<circle cx="${x.toFixed(1)}" cy="${cy+rMaj}" r="${rr.toFixed(1)}" fill="${col}"/>`);
  }
  if(cut){
    const x=blkL+skip*step+step*.5;
    g.push(`<text x="${x.toFixed(1)}" y="${cy-rMaj+3.5}" text-anchor="middle" font-size="9" font-weight="700" fill="${DC.ink3}">⋯</text>`);
    g.push(`<text x="${x.toFixed(1)}" y="${cy+rMaj+3.5}" text-anchor="middle" font-size="9" font-weight="700" fill="${DC.ink3}">⋯</text>`);
  }
  const strip=R.hasLe&&R.margin<STRIP_SF;
  if(strip){
    g.push(`<line x1="${blkL}" y1="${cy-rMaj-5}" x2="${blkL+eng}" y2="${cy-rMaj-5}" stroke="${DC.ng}" stroke-width="1.8" stroke-dasharray="3 3" stroke-linecap="round"/>`);
    g.push(`<line x1="${blkL}" y1="${cy+rMaj+5}" x2="${blkL+eng}" y2="${cy+rMaj+5}" stroke="${DC.ng}" stroke-width="1.8" stroke-dasharray="3 3" stroke-linecap="round"/>`);
  }else if(R.hasLe){
    /* 탭 면 점선 — 위치 고정. 비나사부 값과 무관하다 */
    g.push(`<line x1="${blkL-6}" y1="${cy-rMaj-8}" x2="${blkL-6}" y2="${cy+rMaj+8}" stroke="${DC.ink3}" stroke-width="1.8" stroke-dasharray="3 3" stroke-linecap="round"/>`);
  }
  /* 좌면 압괴 경고 */
  const bear=R.checks.find(c=>c.name==="좌면 면압");
  if(bear&&bear.lvl==="bad")
    g.push(`<path d="M${N(plateL+2,cy-bh-3)} L${N(plateL+2,cy-rMaj-4)}" stroke="${DC.ng}" stroke-width="2" stroke-linecap="round" stroke-dasharray="2 3"/>`)
    ,g.push(`<text x="${plateL+6}" y="${cy-bh-6}" font-size="9.5" font-weight="700" fill="${DC.ng}">좌면 압괴</text>`);

  /* 파괴 모드 라벨은 검토 항목과 같은 판단(compute의 breakMode)을 쓴다 — 여유 기준은 넘었어도
     Le < LeMin이면 과하중 때 나사산이 먼저 뽑히는데, 예전에는 그때도 "볼트 목 파단"이라고 썼다 */
  const modeTxt=idle?"":strip?"뽑힘 지배"
    :R.breakMode==="strip-int"||R.breakMode==="strip-ext"?"과하중 시 뽑힘 먼저"
    :R.breakMode==="head"?"머리 파단":"볼트 목 파단";
  g.push(`<text x="${blkL+eng/2}" y="${cy-rMaj-14}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${col}">${none?"물림 없음":nTrue+"산 물림"+(modeTxt?" · "+modeTxt:"")}</text>`);

  const dy=cy+bh+18;
  g.push(`<path d="M${N(blkL,dy-5)} L${N(blkL,dy+5)} M${N(blkL+eng,dy-5)} L${N(blkL+eng,dy+5)}" stroke="${col}" stroke-width="1.4" stroke-linecap="round"/>`);
  g.push(`<line x1="${blkL}" y1="${dy}" x2="${blkL+eng}" y2="${dy}" stroke="${col}" stroke-width="1.6" stroke-linecap="round"/>`);
  g.push(`<text x="${blkL+eng/2}" y="${dy+17}" text-anchor="middle" font-size="11.5" font-weight="700" fill="${col}">Le ${f1(Le)} mm</text>`);
  /* 미설정 상태의 Le가 기준값인지 길이 한도값인지 구분해 준다 — 8mm 볼트에
     "Le 8.8" 같은 성립 불가 치수가 뜨지 않게 하는 것이 이 표시의 요점이다 */
  if(idle)
    g.push(`<text x="${blkL+eng/2}" y="${dy+32}" text-anchor="middle" font-size="10" font-weight="600" fill="${DC.ink3}">`
      +`${none?"물릴 나사부 없음 · 권장 토크 없음":R.reachCapped?"길이로 물릴 수 있는 최대 · 미설정":"가정값 · 밀어서 맞추세요"}</text>`);
  if(wOn)g.push(`<text x="${plateL-2}" y="${dy+17}" text-anchor="end" font-size="10" font-weight="600" fill="${DC.dim}">${WASHER[R.washer].label}</text>`);
  /* 볼트 길이 치수 — 물림 치수 바깥쪽에 한 줄 더 (제도 관례대로 전체 치수가 아래).
     "나사 길이"로 쓰면 바로 위 비나사부 치수와 나란해져 나사부 길이로 읽힌다. */
  if(R.len!=null){
    const ly=dy+(idle?46:30), lx1=headR, lx2=blkL+eng;
    g.push(`<path d="M${N(lx1,ly-4)} L${N(lx1,ly+4)} M${N(lx2,ly-4)} L${N(lx2,ly+4)}" stroke="${DC.ink3}" stroke-width="1.3" stroke-linecap="round"/>`);
    g.push(`<line x1="${lx1}" y1="${ly}" x2="${lx2.toFixed(1)}" y2="${ly}" stroke="${DC.ink3}" stroke-width="1.4" stroke-linecap="round"/>`);
    g.push(`<text x="${((lx1+lx2)/2).toFixed(1)}" y="${ly+14}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${DC.dim}">볼트 길이 ${R.len} mm${R.H.cone?" (머리 포함)":""}</text>`);
  }
  g.push(`<text x="${W-4}" y="14" text-anchor="end" font-size="10.5" font-weight="600" fill="${DC.ink3}">${MAT[S.mat].label} · τu ${Math.round(tauOf(S.mat))} MPa</text>`);
  $("draw").innerHTML=g.join("");
}

/* ══════════════════════════════════════════════════════════
   슬라이더
   ══════════════════════════════════════════════════════════ */
/* Le 트랙 폭 — 기본은 3.2d지만, 긴 볼트에서는 길이 슬라이더가 Le를 그 위로 밀어올릴 수
   있다. 도달 가능한 최대 물림까지 덮어야 썸이 끝에 박히거나 ARIA가 범위를 벗어나지 않는다.
   연질 모재(수지·알루미늄)에서는 적합 기준선 자체가 3.2d를 넘으므로 그것도 덮는다. */
const leMax=()=>{
  if(!P||P.err)return 16;
  let m=Math.max(P.d*3.2,8);
  const reach=availLen();
  if(reach!=null)m=Math.max(m,reach);
  /* 적합 기준선까지 덮되 무한정 늘리지는 않는다. 수지 모재는 기준선이 15d를 넘어(M5 POM
     76.9mm) 트랙을 거기까지 늘리면 실무 구간이 왼쪽 7%로 뭉개져 슬라이더를 못 쓴다.
     6d에서 끊고, 넘어간 기준선은 트랙 끝에 붙여 "눈금 밖"으로 표시한다. */
  if(R&&isFinite(R.LeOk))m=Math.max(m,Math.min(R.LeOk*1.08,P.d*6));
  /* 지금 값이 트랙 밖이면 눈금을 늘려서라도 덮는다 — 안 그러면 썸이 끝에 박히고
     ARIA가 valuenow > valuemax인 범위를 읽는다. 저장값 복원처럼 밖에서 들어온
     값에 대한 마지막 방어선이다(키보드 쪽은 clampLe이 막는다). */
  if(R&&R.hasLe&&isFinite(R.Le))m=Math.max(m,R.Le);
  return m;
};

/* ── 체결부 치수 ─────────────────────────────────────────
   L = 머리 + 체결 두께 + Le. 자유도가 2라 두 값만 제어하고 나머지는 유도한다.
   볼트 길이가 우선이다 — 길이를 바꾸면 체결 두께(판재)는 그대로 두고 물림이 따라온다.
   Le 슬라이더는 반대로 길이를 두고 체결 두께를 바꾼다. */
/* headHOf: 접시머리 높이 [mm](다른 머리는 0) · lenOn: 길이 슬라이더를 보일지 · snapIn: 목록에서 v에 가장 가까운 값 */
const headHOf =()=>(P&&!P.err&&HEAD[S.head].cone)?cskHead(P.d):0;
const lenOn   =()=>S.lenSlider&&!!P&&!P.err;
const snapIn  =(list,v)=>list.reduce((a,b)=>Math.abs(b-v)<Math.abs(a-v)?b:a);
/* 머리 밑에서 쓸 수 있는 길이 = 체결 두께 + 물림 */
const availLen=()=>{
  if(!P||P.err||P.len==null)return null;
  /* 접시 머리보다 짧은 길이는 성립하지 않는다 — 음수를 흘리면 leCap이 0이 되어
     슬라이더가 이유 없이 잠긴 것처럼 보인다. null로 돌리면 검토 항목이 이유를 말한다. */
  const a=P.len-headHOf();
  return a>0?a:null;
};
/* 볼트 길이 슬라이더 상한 — 호칭경 기준으로 잡고 표준 길이에 맞춘다.
   이미 입력된 길이가 그보다 길면 그 길이까지 덮어야 한다. 안 그러면 ARIA 범위를
   벗어나고, 슬라이더를 한 번 건드린 순간 볼트가 조용히 짧아진다. */
const lenMax  =()=>{const t=Math.max(25,8*(P&&!P.err?P.d:5),
                                     (P&&!P.err&&P.len!=null)?P.len:0);
                    return BOLT_LEN.find(v=>v>=t)||BOLT_LEN[BOLT_LEN.length-1];};
/* 판재는 최소한 관통해야 하므로 이 아래로는 못 줄인다 — 슬라이더 눈금으로도 쓴다.
   물림이 미설정이면 체결 두께도 아직 뜻이 없으므로 머리 높이만 바닥으로 둔다.
   grip이 곧 체결 두께라 여기에 머리 높이를 또 더하면 안 된다. */
const lenMin  =()=>S.Le>0?Math.max(headHOf(),S.grip||0):headHOf();
/* 바닥을 만족하는 표준 길이 목록 — 없으면 길이를 건드리지 않는다 */
/* 바닥은 판재 관통, 천장은 사양이 받아 주는 한계 — 위를 안 자르면 화살표 키가
   BOLT_LEN 끝(200)까지 걸어가고 그 값이 사양 상한을 넘으면 오류 상태가 된다.
   바닥은 엄격 부등호다 — 판재 두께와 같은 길이는 볼트 끝이 탭 면에서 멈춰 물림이 0이다.
   예전에는 Home 한 번에 그 길이(M5 판재 6 → M5-6)로 내려가 물림 없는 상태가 됐다. */
const lenPicks=()=>{
  const hi=(P&&!P.err)?lenCapOf(P.d):Infinity;
  return BOLT_LEN.filter(x=>x>lenMin()&&x<=hi);
};
/* 사양 문자열을 다시 쓰되 비표준 피치와 머리 표기는 보존한다 */
function specWithLen(len){
  const h=S.head!=="std"?" "+HEAD[S.head].label.replace(" CS",""):"";
  const pit=(P.pitch!==PITCH[P.d])?"x"+P.pitch:"";
  return "M"+P.d+pit+h+(len!=null?"-"+len:"");
}
/* 머리를 칩·시트로 직접 고르면 사양 문자열의 머리 표기도 같이 바꾼다. 문자열과 선택이
   어긋나 있으면 다음 한 글자 편집에서 어느 쪽을 따를지 모호해지고, 예전에는 그 자리에서
   머리가 조용히 '표준'으로 돌아갔다. 사양이 오류 상태면 문자열은 두고 선택만 남긴다
   (headAuto=false — 머리 표기가 없는 문자열은 이 선택을 덮지 않는다). */
function pickHead(h){
  S.head=h; S.headAuto=false;
  const p=parse(S.spec);
  if(!p.err){P=p; S.spec=specWithLen(p.len); $("spec").value=S.spec;}
}
/* 길이 슬라이더 값 v [mm] → 표준 길이로 스냅해 사양 문자열을 다시 쓴다. 길이가 바뀌었으면 true */
function setBoltLen(v){
  const ok=lenPicks();
  if(!ok.length)return false;            // 판재를 관통하는 표준 길이가 없다
  const L=snapIn(ok,v);
  if(P.len===L)return false;
  S.spec=specWithLen(L); $("spec").value=S.spec;
  return true;
}
/* Le 상한 — 볼트 밖으로도, 나사가 없는 비나사부 구간으로도 물릴 수 없다.
   비나사부가 볼트보다 길면 애초에 성립하지 않는 입력이라 검토 항목이 따로 잡는다. */
function leCap(){
  const a=availLen();
  if(a==null||!S.shank)return a==null?Infinity:a;
  /* 불완전 나사부 2피치까지 빼야 나사 런아웃 검사와 기준이 맞는다 —
     안 빼면 슬라이더를 끝까지 민 순간 바로 NG가 뜬다 */
  const th=a-S.shank-2*(P.pitch||0);
  return th>0?th:a;
}
/* 볼트 길이가 없으면 물리적 상한(leCap)이 없다. 그대로 두면 화살표 키를 계속 눌러
   Le를 트랙 밖까지 밀 수 있고, 썸은 끝에 붙은 채 숫자와 나사산 수만 올라간다.
   트랙 상한을 함께 씌운다 — 길이가 있으면 leCap ≤ leMax라 동작이 달라지지 않는다. */
function clampLe(v){ return Math.max(0,Math.min(v,leCap(),leMax())); }
/* 판재 두께를 비나사부에 맞췄을 때의 물림 — 제안값.
   실무에서 부분나사 볼트를 고르는 순서가 "판재 두께 = 비나사부"이므로 값을 넣으면
   물림이 따라오는 게 자연스럽다. 다만 자동으로 덮어쓰지는 않는다 — 비나사부와 판재
   두께가 반드시 같아야 하는 것도 아니고(스페이서·카운터보어), 슬라이더로 맞춘 값이
   예고 없이 사라지면 안 된다. 그래서 버튼으로 제안만 한다.
   여유는 나사 런아웃 검토가 쓰는 10%를 그대로 써서, 제안을 눌렀는데 곧바로
   "주의"로 떨어지는 일이 없게 한다 — slack ≥ 0.1·Lk 를 만족하는 최대 물림이다. */
function leFit(){
  const a=availLen();
  if(a==null||!(S.shank>0)||!P||P.err)return null;
  const need=(S.shank+2*(P.pitch||0))/0.9;      // 여유 10% 기준을 만족하는 최소 체결 두께
  /* 내림한 뒤 슬라이더 한 칸(0.1mm)을 더 뺀다. 기준선에 딱 붙이면 부동소수 오차만으로도
     여유가 기준 아래로 떨어져, 제안을 누른 즉시 "주의"가 뜬다. */
  const v=Math.floor((a-need)*10)/10-0.1;
  return v>0.05 ? Math.min(v,leCap()) : null;
}
/* Le 슬라이더 전용 — 길이는 그대로 두고 체결 두께가 차이를 흡수한다.
   이렇게 갱신해 둬야 render의 "길이 우선" 유도와 어긋나지 않는다.
   grip은 체결 두께 Lk = 볼트 길이 − 물림. 머리 높이를 빼지 않는다. */
function setLe(v){
  S.Le=clampLe(v);
  /* 길이가 없으면 판재 두께도 아직 모른다 — 0으로 두면 나중에 길이를 넣는 순간
     "판재 0"으로 읽혀 물림이 볼트 길이 전체로 튄다. null로 두고 길이가 생길 때 세운다. */
  S.grip = (P&&!P.err&&P.len!=null&&S.Le>0) ? Math.max(0,Math.round((P.len-S.Le)*100)/100) : null;
}
/* 트랙 폭 캐시 — clientWidth는 레이아웃 강제 계산이다. 드래그 중에는 스타일을 쓴
   직후 다시 읽어 프레임마다 리플로우가 두 번 일어나므로, 폭이 바뀔 수 있는 시점
   (전체 렌더·리사이즈·슬라이더 펼침)에만 재측정하고 드래그 프레임은 캐시를 쓴다. */
const TW={le:0,len:0};
function measureTracks(){
  TW.le =$("track").clientWidth||TW.le||300;
  TW.len=$("ltrack").clientWidth||TW.len||300;
}
/* 두 슬라이더(볼트 길이·물림 Le)의 썸·채움·눈금(최소·적합·상한)·라벨·ARIA를 R에 맞춘다.
   measure=true면 트랙 폭을 다시 잰다(리사이즈·펼침 직후만) */
function updateSlider(measure){
  if(!R)return;
  if(measure||!TW.le)measureTracks();
  /* 볼트 길이 트랙 — 켰을 때만. 체결 두께 0이 되는 지점을 눈금으로 찍는다 */
  if(lenOn()){
    const lt=$("ltrack"), lw=TW.len, lmax=lenMax();
    const lat=v=>Math.max(0,Math.min(1,v/lmax))*lw;
    const lpx=lat(P.len!=null?P.len:lenMin());
    $("lthumb").style.left=lpx+"px";
    $("lthumb").classList.toggle("ghost",P.len==null);
    $("lfill").style.width=(P.len!=null?lpx:0)+"px";
    $("ltickMin").style.left=lat(lenMin())+"px";
    lt.setAttribute("aria-valuenow",P.len!=null?P.len:0);
    /* 하한은 판재를 관통하는 길이라 0이 아니다 — 0으로 두면 스크린리더가 실제로 갈 수
       없는 범위를 읽어 준다 */
    lt.setAttribute("aria-valuemin",f1(lenMin()));
    lt.setAttribute("aria-valuemax",lmax);
    lt.setAttribute("aria-valuetext",(P.len!=null?P.len+"mm":"미지정")
      +", 물림 "+f1(R.LeShow)+"mm"+(R.hasLe?"":R.noReach?" (물릴 나사부 없음)":" (가정)")
      +", 체결 두께 "+(R.Lk!=null?f1(Math.max(0,R.Lk)):"—")+"mm");
  }

  const max=leMax(), t=$("track"), w=TW.le;
  const at=v=>Math.max(0,Math.min(1,v/max))*w;
  const px=at(R.LeShow);
  $("thumb").style.left=px+"px";
  $("thumb").classList.toggle("ghost",!R.hasLe);
  $("fill").style.width=(R.hasLe?px:0)+"px";

  /* 물림 상한 눈금 — 비나사부뿐 아니라 볼트 길이만으로도 상한이 생긴다.
     슬라이더가 왜 거기서 멈추는지 두 경우 모두 보이게 한다. */
  const cap=leCap(), capShown=isFinite(cap)&&cap<max-0.01;
  $("tickCap").hidden=!capShown;
  if(capShown)$("tickCap").style.left=at(cap)+"px";

  const pMin=at(R.LeMin), pOk=at(R.LeOk);
  $("tickMin").style.left=pMin+"px";
  $("tickOk").style.left=pOk+"px";
  /* 라벨은 양 끝에서 잘리지 않도록 클램프 */
  const clamp=(x,pad)=>Math.max(pad,Math.min(w-pad,x));
  $("lblMin").style.left=clamp(pMin,20)+"px";
  $("lblOk").style.left=clamp(pOk,32)+"px";
  /* 두 라벨이 겹치면 '최소'를 숨긴다 */
  $("lblMin").classList.toggle("hide",Math.abs(pOk-pMin)<58);
  /* Le만으로는 적합해질 수 없으면 기준선을 흐리고 문구를 바꾼다.
     기준선이 트랙 밖으로 나간 경우(수지 모재)에는 잘린 위치가 기준인 것처럼 보이면 안 되므로
     실제 값을 라벨에 적고 눈금을 흐린다. */
  const okOff=R.LeOk>max+0.01;
  $("lblOk").textContent=okOff?"적합 "+f1(R.LeOk)+"mm ▶":R.okPossible?"적합 기준":"Le 기준";
  $("lblOk").classList.toggle("blocked",!R.okPossible||okOff);
  $("tickOk").classList.toggle("blocked",!R.okPossible||okOff);

  t.setAttribute("aria-valuenow",R.hasLe?f1(R.Le):0);
  t.setAttribute("aria-valuemax",f1(max));
  t.setAttribute("aria-valuetext",R.hasLe
    ?f1(R.Le)+"mm, "+R.threads.toFixed(1)+"산, 판정 "+R.tag
    :R.noReach?"미설정, 물릴 나사부 없음, 판정 "+R.tag
    :"미설정, "+(R.reachCapped?"볼트 길이 한도 ":"시작값 ")+f1(R.LeShow)+"mm 가정");
}
/* 물림 Le 슬라이더 — 포인터 드래그(rAF로 프레임당 1회, render(true) 빠른 경로)와 키보드
   (←→ 한 칸 = 호칭경/10 mm, PageUp/Down 5칸, End 물릴 수 있는 끝, Home 미설정).
   판정이 "적합"으로 넘어가는 순간에만 진동·"탁!" 표시를 낸다 */
(function slider(){
  const t=$("track"); let drag=false,pid=null;
  /* 물림 기준선을 아래에서 위로 넘는 순간의 손맛 — 최소 기준 "틱!"(작고 흐리게), 적합 기준 "탁!".
     전체 판정이 아니라 물림 깊이 기준이라, 면압 등 다른 항목이 막고 있어도 "탁!"은 난다.
     글자 색은 전체 판정 색(--st)을 따르므로 다른 항목이 막으면 주황·빨강 "탁!"이 된다. */
  const pop=(text,tick,vib)=>{
    const th=$("thumb"), sn=$("snap");
    th.classList.add("pulse"); setTimeout(()=>th.classList.remove("pulse"),260);
    if(navigator.vibrate)try{navigator.vibrate(vib)}catch(e){}
    sn.textContent=text; sn.classList.toggle("tick",tick); sn.style.left=th.style.left;
    sn.classList.remove("go"); void sn.offsetWidth; sn.classList.add("go");
  };
  const cueLe=(a,b)=>{
    if(!R||P&&P.err)return;
    const mn=R.LeMin, ok=R.LeOk;
    if(!(isFinite(mn)&&isFinite(ok)&&b>a))return;     // 늘리는 방향으로 넘을 때만
    if(a<ok&&b>=ok) pop("탁!",false,50);      // 큰 진동 — 웹 진동은 세기 대신 길이로만 구분된다
    else if(a<mn&&b>=mn) pop("틱!",true,10);  // 작은 진동
  };
  const frac=x=>{const r=t.getBoundingClientRect();
    return Math.max(0,Math.min(1,(x-r.left)/r.width));};
  const set=(x,haptic)=>{
    const prev=S.Le;
    setLe(Math.max(.1,Math.round(frac(x)*leMax()*10)/10));
    render(true);
    if(haptic) cueLe(prev,S.Le);
  };
  let raf=null,px=null;
  t.addEventListener("pointerdown",e=>{
    drag=true; pid=e.pointerId;
    set(e.clientX,false); try{t.setPointerCapture(e.pointerId)}catch(_){} e.preventDefault();
  });
  window.addEventListener("pointermove",e=>{
    if(!drag||(pid!==null&&e.pointerId!==pid))return;
    px=e.clientX;
    if(raf)return;                       // 프레임당 1회로 제한
    raf=requestAnimationFrame(()=>{raf=null;if(drag)set(px,true);});
  },{passive:true});
  const end=()=>{
    if(!drag)return; drag=false;
    if(raf){cancelAnimationFrame(raf);raf=null;}
    try{if(pid!==null)t.releasePointerCapture(pid)}catch(_){} pid=null;
    render();                            // 드래그 종료 시 전체 갱신
  };
  window.addEventListener("pointerup",end); window.addEventListener("pointercancel",end);
  t.addEventListener("keydown",e=>{
    const st=P&&!P.err?Math.max(.1,Math.round(P.d)/10):.5;
    const at0=S.Le>0?S.Le:(R&&!R.noReach?R.LeShow:0);   // 미설정이면 화면에 보이는 가정값에서 움직인다
    const go=v=>{const prev=S.Le;setLe(v);render();cueLe(prev,S.Le);e.preventDefault();};
    if(e.key==="ArrowRight"||e.key==="ArrowUp")go(Math.round((at0+st)*10)/10);
    else if(e.key==="ArrowLeft"||e.key==="ArrowDown")go(Math.max(0,Math.round((at0-st)*10)/10));
    /* 물릴 수 있는 끝까지 — 길이 미지정이면 상한이 없으니 트랙 끝으로 */
    else if(e.key==="End"){const c=leCap(); go(isFinite(c)?c:leMax());}
    else if(e.key==="PageUp")go(Math.round((at0+st*5)*10)/10);
    else if(e.key==="PageDown")go(Math.max(0,Math.round((at0-st*5)*10)/10));
    else if(e.key==="Home"){S.Le=0;S.grip=null;render();e.preventDefault();}
  });
})();

/* 볼트 길이 슬라이더 (선택) — 표준 길이로 스냅하고 사양 문자열을 다시 쓴다 */
(function lenSlider(){
  const t=$("ltrack"); let drag=false,pid=null,raf=null,px=null;
  const set=x=>{
    if(!lenOn())return;
    const r=t.getBoundingClientRect();
    const f=Math.max(0,Math.min(1,(x-r.left)/r.width));
    if(setBoltLen(f*lenMax()))render();
  };
  t.addEventListener("pointerdown",e=>{
    drag=true; pid=e.pointerId; set(e.clientX);
    try{t.setPointerCapture(e.pointerId)}catch(_){} e.preventDefault();
  });
  window.addEventListener("pointermove",e=>{
    if(!drag||(pid!==null&&e.pointerId!==pid))return;
    px=e.clientX;
    if(raf)return;
    raf=requestAnimationFrame(()=>{raf=null;if(drag)set(px);});
  },{passive:true});
  const end=()=>{
    if(!drag)return; drag=false;
    if(raf){cancelAnimationFrame(raf);raf=null;}
    try{if(pid!==null)t.releasePointerCapture(pid)}catch(_){} pid=null;
  };
  window.addEventListener("pointerup",end); window.addEventListener("pointercancel",end);
  t.addEventListener("keydown",e=>{
    if(!lenOn())return;
    const ok=lenPicks();
    if(!ok.length)return;
    const step=/^(ArrowRight|ArrowUp|ArrowLeft|ArrowDown|Home|End)$/.test(e.key);
    if(!step)return;
    e.preventDefault();
    /* 길이가 아직 없으면 첫 키 입력이 길이를 세운다 — 이게 없으면 키보드만으로는
       길이를 영원히 지정할 수 없다 (포인터 전용 기능이 되어 버린다) */
    if(P.len==null){
      if(setBoltLen(Math.max(4*P.d,ok[0])))render();
      return;
    }
    /* 현재 길이가 후보에 없을 수도 있으니 후보 안에서 가장 가까운 칸을 기준으로 잡는다 */
    const i=ok.indexOf(snapIn(ok,P.len));
    const j=e.key==="Home"?0
           :e.key==="End"?ok.length-1
           :(e.key==="ArrowRight"||e.key==="ArrowUp")?Math.min(ok.length-1,i+1)
           :Math.max(0,i-1);
    if(setBoltLen(ok[j]))render();
  });
})();
/* 물림을 미설정으로 되돌림 · 비나사부에 맞춘 물림 제안 적용 */
$("leReset").onclick=()=>{S.Le=0;S.grip=null;render();};
$("leFit").onclick=()=>{const v=leFit(); if(v!=null){setLe(v);render();}};

/* ══════════════════════════════════════════════════════════
   계산 근거

   근거 출처 — 계산 단계마다 어디서 나온 값인지 함께 표기한다.
   공식만 남기면 규격에서 온 값과 자체 경험값이 구분되지 않는다.
   t : 1 공식 표준규격 / 2 볼트 체결 설계 표준 / 3 전문 자료·제조사 TDS / 4 자체 경험값
   ══════════════════════════════════════════════════════════ */
const SRC={
  iso898 :{t:1,label:"ISO 898-1",       note:"강도구분 기계적 성질 · 유효단면적 정의"},
  iso3506:{t:1,label:"ISO 3506-1",      note:"스테인리스 볼트 기계적 성질"},
  iso261 :{t:1,label:"ISO 261 / 68-1",  note:"기본 산형 · 피치 · 유효경/골지름"},
  iso4762:{t:1,label:"ISO 4762",        note:"육각홀붙이 머리 좌면 지름 dw min"},
  din127 :{t:1,label:"DIN 127",         note:"스프링 와셔 치수 — 이완 방지 효과는 규정하지 않음"},
  iso4032:{t:1,label:"ISO 4032",        note:"표준 너트 높이 — TDS 시험의 기준 물림"},
  jis    :{t:1,label:"JIS · KS 재료규격", note:"모재 인장강도 (G4051 · G3101 · G5501 등)"},
  vdi    :{t:2,label:"VDI 2230",        note:"볼트 체결 설계 지침 · 표 A5 마찰계수 등급"},
  nutf   :{t:3,label:"nut-factor 관행",  note:"등가 K 환산 표기 — T=K·F·d 자체는 규격 아님"},
  roet   :{t:3,label:"Rötscher 원추",    note:"부재 강성 30° 압축 원추 모델 (Shigley) — VDI의 대체 원통식과 다름"},
  iso7380:{t:1,label:"ISO 7380-1",     note:"버튼머리 지름 — M3~M5는 1.90d, M6 이상은 1.75d"},
  iso7089:{t:1,label:"ISO 7089/7093",  note:"평·대형 와셔 외경"},
  iso10642:{t:1,label:"ISO 10642",      note:"접시머리 높이 · 머리 내력 80% (NOTE 2) — 8.8·10.9·12.9 모두 포함"},
  tds    :{t:3,label:"Henkel TDS",      note:"LOCTITE 제품 데이터시트 (ISO 10964 시험)"},
  mfr    :{t:3,label:"제조사 공표값",    note:"Unbrako 420/800 MPa · Bossard 감액 토크표 · Hobson 체결 토크표"},
  own    :{t:4,label:"자체 경험값",      note:"규격 근거 없음 — 실물 시험으로 재교정 필요"}
};
const SRC_TIER=[
  {t:1,star:"★★★★★", name:"공식 표준규격",         ex:"ISO · DIN · JIS · KS"},
  {t:2,star:"★★★★★", name:"볼트 체결 설계 표준",    ex:"VDI 2230"},
  {t:3,star:"★★★★☆", name:"전문 자료 · 제조사 TDS", ex:"Bossard · Bolt Science · Henkel"},
  {t:4,star:"검증 필요",name:"자체 경험 보정값",      ex:"실물 파단 시험으로 재교정해야 함"}
];
/* 배지에 title만 달면 터치 기기에서는 근거 설명을 볼 방법이 없다.
   설명은 아래 "출처 목록"에 항상 펼쳐 두고, 배지에는 aria-label로도 붙인다. */
/* 좌면 지름의 출처는 머리 형상마다 다르다. 전부 "ISO 4762"로 적으면 자체 설정값이
   tier-1 규격 배지를 달고 나간다 — 저두 1.50d와 SEMS 2.10d가 그랬다. */
const seatSrc=H=>H.semsW  ? {txt:"SEMS 머리를 ISO 4762 좌면 지름 dw로 가정", key:"own"}
              :H.iso      ? {txt:"ISO 4762 좌면 지름 dw",   key:"iso4762"}
              :H.iso7380  ? {txt:"ISO 7380-1 머리 지름 × "+DW_DK_BTN+" (dw 근사 — 원표 대조 필요)", key:"iso7380"}
              :             {txt:"자체 설정 좌면 배수 "+(H.dhr||0).toFixed(2)+"d", key:"own"};
/* 근거 배지 묶음 HTML — SRC 키 목록을 받아 등급 색(t1~t4) 배지로. 설명은 title·aria-label에 */
const srcTag=(...keys)=>`<span class="srcs">`+keys.map(k=>{
  const s=SRC[k];
  const full=s.label+" — "+s.note;
  return `<i class="src t${s.t}" title="${esc(full)}" aria-label="${esc("근거: "+full)}">${esc(s.label)}</i>`;
}).join("")+`</span>`;

/* 계산 근거 아코디언 — 단계마다 식에 실제 숫자를 넣어 보여 주고 근거 배지를 붙인다.
   유효단면적 → 강도 → 축력 → 체결토크 → 조합응력 → 뽑힘 → 좌면 면압 → (비나사부) → (작용 하중)
   → 필요 최소 물림 → 근거 등급 범례. 조건부 단계가 있어 번호는 sn()로 차례대로 매긴다 */
function writeBasis(){
  if(!R)return;
  /* 비나사부 단계가 조건부로 끼어들므로 번호를 고정하지 않고 순서대로 매긴다 */
  const b=[]; let _n=0; const sn=()=>++_n;
  b.push(`<span class="st">${sn()} · 볼트 유효단면적</span>As = π/4 × (${R.d} − 0.938194 × ${R.p})² = <b>${f2(R.As)} mm²</b>`
    +`<br><span class="mut">0.938194는 유효경 d₂와 골지름 d₃의 평균 계수 — 나사 기본 산형에서 유도됩니다</span>`
    +srcTag("iso898","iso261"));
  b.push(`<span class="st">${sn()} · 강도구분 ${R.cls}</span>σy ${R.C.sy} MPa · σu ${R.C.su} MPa`
    +(R.C.big?`<br><span class="mut">ISO 898-1은 8.8을 호칭경으로 나눕니다 — d>16이라 830/660 MPa를 적용했습니다 (d≤16은 800/640).</span>`:``)
    +(R.H.rl
      ? `<br>머리 내력 = 나사부의 <b>${(R.H.fu*100).toFixed(0)}%</b> → 파단 하중 ${f0(R.FuHead)} N`
        +`<br><span class="mut">ISO 10642 NOTE 2 — "The loadability in the head is assumed to be 80% of `
        +`that in the thread for all sizes and all property classes". 전 등급 공통이며 <b>등급 상한이 아닙니다</b>. `
        +`ISO 10642 · ISO 14581 · JIS B 1194 모두 12.9를 포함하므로 선택한 등급을 낮추지 않습니다.</span>`
      : ``)
    +srcTag(/^A2/.test(R.cls)?"iso3506":"iso898",...(R.H.rl?["iso10642"]:[])));
  let s3=`<span class="st">${sn()} · 축력</span>목표 = ${S.preload}% × ${f2(R.As)} × ${R.C.sy} = ${f0(R.Fwant)} N`;
  if(R.H.fp<1) s3+=`<br>머리 형상 조임 계수 ×${R.H.fp.toFixed(2)} → <b>${f0(R.Fhead)} N</b>`
    +`<span class="mut"> — ${R.H.rl
        ? `육각홀이 먼저 한계라 조일 수 있는 축력이 줄어듭니다. 제조사 공표값 기준 `
          +`(Unbrako 목표 응력 420 / 표준 800 MPa = 0.53 · Bossard 감액 토크 ≈0.45 · Hobson ≈0.63)`
        : `자체 경험값 — 규격 근거 없음`}</span>`;
  /* 물림 0이면 축력이 0인 이유는 뽑힘 하향 제한이 아니다 — 그 문구를 쓰면 원인을 잘못 짚는다 */
  if(R.noReach&&!R.hasLe) s3+=`<br><span class="bad">물릴 나사부가 없어 걸 수 있는 축력이 <b>0 N</b>입니다 — 권장 토크를 내지 않습니다</span>`;
  else if(R.limited) s3+=`<br><span class="bad">산포 상한 축력에서 뽑힘 안전율 ${STRIP_SF.toFixed(1)}을 지키도록 <b>${f0(R.Feff)} N</b>으로 하향 제한</span>`;
  else s3+=`<br>적용 축력 <b>${f0(R.Feff)} N</b>`;
  s3+=`<br><span class="mut">마찰 산포 ±${K_SCAT*100}% → 실제 ${f0(R.Flo)} ~ ${f0(R.Fhi)} N. `
     +`이 폭은 VDI 2230의 조임계수 αA ≈ 1.8에 해당합니다. `
     +`검토마다 불리한 쪽을 씁니다 — 작용 하중(클램프력)은 하한 ${f0(R.Flo)} N, 뽑힘·좌면 면압은 상한 ${f0(R.Fhi)} N.<br>`
     +`<b>목표 축력 ${S.preload}%는 순수 인장 기준</b>입니다. 비틀림을 더한 실제 항복 이용률은 `
     +`아래 조합응력 단계에서 <b>${pctCmp(R.util,[0.90,1.0])}</b>로 나옵니다 — VDI가 말하는 "이용률 90%"와 `
     +`같은 뜻이 아닙니다.<br>`
     +`목표 축력 비율과 뽑힘 안전율 ${STRIP_SF.toFixed(1)}(산포 상한 기준)은 규격이 아니라 자체 설정값입니다.`
     +(R.H.rl?` 머리 조임 계수는 제조사 공표값, 머리 내력 ${(R.H.fu*100).toFixed(0)}%는 규격값입니다.`
             :R.H.fp<1?` 머리 형상 계수도 자체 설정값입니다.`:``)+`</span>`
     +srcTag("vdi",R.H.rl?"mfr":"own");
  b.push(s3);
  /* 마찰은 VDI 2230 세 항으로 푼다. 예전에는 K 하나만 보여줬는데, K 숫자와 μ 숫자가
     다르다는 사실이 그 뒤에 가려져 있었다 — 화면에 μ를 직접 띄우는 것이 이 단계의 요점이다. */
  const d2=R.d-0.6495*R.p, DKm=R.DKm, SG=R.SG;
  const fricOut = R.H.cone ? R.dLoad : SG.dwH;
  const wasOn = SG.wOD>0;
  b.push(`<span class="st">${sn()} · 체결토크</span>`
    +`M = F × [0.16·P + 0.58·d₂·μ<sub>G</sub> + (D<sub>Km</sub>/2)·μ<sub>K</sub>]<br>`
    +`= ${f0(R.Feff)} × [0.16×${R.p} + 0.58×${f2(d2)}×${R.mu} + (${f2(DKm)}/2)×${R.mu}]`
    +` = <b>${sig3(R.Trec)} N·m</b>${leAssumed()?` <span class="wr">(물림 ${f1(R.LeShow)} mm 가정)</span>`:""}<br>`
    +`<span class="mut">마찰계수 <b>μ ${R.mu}</b> — VDI 2230 표 A5 <b>${R.kf.cls}등급</b> `
    +`(${R.kf.band[0]}~${R.kf.band[1]}) · ${esc(R.kf.label)}<br>`
    +`d₂ 유효경 ${f2(d2)} mm · D_Km 좌면 유효 마찰경 ${f2(DKm)} mm `
    +`= (${R.H.cone?"접시 이론 머리 지름 2.24d":"머리 좌면 dw"} ${f2(fricOut)} + `
    +`${wasOn?(R.H.semsW&&!R.washerOn?"일체 와셔 내경":"와셔 내경"):"구멍"} ${f2(SG.dIn)}) / 2`
    +(wasOn?`<br>와셔가 있어도 머리는 와셔 위에서 미끄러지므로(마찰 모멘트가 작은 계면) 마찰 지름은 머리 좌면 기준입니다. `
      +`와셔 외경 ${f1(SG.wOD)} mm는 판재 면압에만 들어갑니다.`:``)+`</span>`
    +`<br>등가 K = M/(F·d) = <b>${R.K.toFixed(3)}</b> `
    +`<span class="mut">— 관행식 T = K·F·d로 환산한 값입니다. `
    +`<b>K와 μ는 같은 숫자가 아닙니다</b>: 피치 성분 0.16P가 K 안에 이미 들어 있어 `
    +`K 0.20은 μ 0.145에 해당합니다.</span>`
    +`<br><span class="${R.kf.cls==="C"||R.kf.cls==="D"?"wr":"mut"}">`
    +`이 등급 폭(μ ${R.kf.band[0]}~${R.kf.band[1]})만으로도 토크는 `
    +`<b>${sig3(R.Klo*R.Feff*R.d/1000)} ~ ${sig3(R.Khi*R.Feff*R.d/1000)} N·m</b> 범위입니다 — `
    +`표면 상태를 잘못 고르면 이만큼 어긋납니다.</span>`
    +srcTag("vdi","nutf"));
  b.push(`<span class="st">${sn()} · 체결 중 조합응력</span>인장 σ = ${R.sigma.toFixed(0)} MPa · 비틀림 τ = ${R.tau.toFixed(0)} MPa `
    +`<span class="mut">(나사부 토크 ÷ W<sub>p</sub>, W<sub>p</sub> = π·d<sub>S</sub>³/16, d<sub>S</sub> = ${f2(R.d-0.938194*R.p)} mm)</span><br>`
    +`σred = √(σ² + 3(${KM_TAU}τ)²) = <b>${R.sigEq.toFixed(0)} MPa</b> = 항복의 `
    +`<span class="${R.util>1?"bad":R.util>0.90?"wr":"good"}">${pctCmp(R.util,[0.90,1.0])}</span>`
    +`<br><span class="mut">VDI 2230 체결 상태(FM,zul 식): 식 안의 3/2·(d₂/d₀) 계수를 탄성 τ로 풀면 0.75배가 됩니다 `
    +`— 비틀림 단면의 소성 지지 효과입니다. 비틀림 감소계수 k<sub>τ</sub> ${K_TAU}는 체결이 끝난 뒤 `
    +`<b>사용 상태</b> 검토(외력 포함 볼트 응력)에만 씁니다. `
    +`전체 토크 중 나사부 성분은 <b>${(R.tgf*100).toFixed(0)}%</b> — 체결토크식의 앞 두 항을 세 항 합으로 나눈 값입니다.<br>`
    +`산포 상한 축력 ${f0(R.Fhi)} N에서는 같은 식으로 <b>${pctCmp(R.utilHi,[1.0])}</b>입니다. `
    +`판정은 공칭(목표 축력 %) 기준이고, 상한 쪽 값은 토크법의 한계로 따로 알립니다.</span>`
    +srcTag("vdi","iso261"));
  if(R.hasLe){
    const shearF=R.M.shear||1;
    const D1=R.d-1.082532*R.p;
    const fInt=R.kInt*R.Le, fExt=R.kExt*R.Le;
    b.push(`<span class="st">${sn()} · 나사산 뽑힘</span>`
      +`암나사(모재 ${R.M.label}) τu = 0.6${shearF!==1?" × "+shearF:""} × ${R.M.su} = ${Math.round(R.tauU)} MPa<br>`
      +`&nbsp;A = 0.875 × π × d ${R.d} × Le ${f2(R.Le)} × ${KNOCK} = ${f2(R.Ats)} mm² → <b>${f0(fInt)} N</b><br>`
      +`수나사(볼트 ${R.cls}) τ = 0.6 × ${R.C.su} = ${Math.round(0.6*R.C.su)} MPa<br>`
      +`&nbsp;A = 0.75 × π × D₁ ${f2(D1)} × Le ${f2(R.Le)} × ${KNOCK} = ${f2(fExt/(0.6*R.C.su))} mm² → <b>${f0(fExt)} N</b><br>`
      +`지배: <b>${R.stripExt?"수나사(볼트)":"암나사(탭)"}</b> ${f0(R.Fstrip)} N / 산포 상한 축력 ${f0(R.FhiHead)} N = 여유 `
      +`<span class="${R.margin<STRIP_SF?"bad":R.margin<STRIP_WARN?"wr":"good"}">${fmtCmp(R.margin,2,[1.0,STRIP_SF,STRIP_WARN])}배</span>`
      +` <span class="mut">(기준 ${STRIP_SF.toFixed(1)} · 여유 ${STRIP_WARN.toFixed(2)})</span>`
      +`<br><span class="mut">암나사는 바깥지름 d에서, 수나사는 암나사 안지름 D₁에서 잘립니다(VDI 2230 R8). `
      +`0.875 = 0.5 + tan30° × 0.649519, 0.75 = 0.5 + tan30° × 0.433013 — 60° 나사 기하에서 유도된 값이고, `
      +`<b>${KNOCK}만 자체 경험 보정</b>입니다 (문헌 0.6~0.85). τ = 0.6σu도 규격이 아닌 공학 통칙입니다. `
      +`안전율은 산포 상한 축력 기준 ${STRIP_SF.toFixed(1)}(공칭 기준 ${(STRIP_SF/(1-K_SCAT)).toFixed(1)}과 같은 경계)입니다.</span>`
      +srcTag("iso261","jis","own"));
  }else if(R.LeAssume!=null){
    /* Le 미설정이어도 "탭 충분"을 무조건 가정하지는 않는다 — 볼트가 내줄 수 있는
       물림이 기준에 못 미치면 그 한도로 축력을 묶고, 그 사실을 여기에 남긴다 */
    b.push(`<span class="st">${sn()} · 나사산 뽑힘</span>`
      +`<span class="wr">Le 미설정</span>`
      +(R.LeReach!=null?` — 볼트 길이로 도달 가능한 최대 물림 <b>${f1(R.LeReach)} mm</b>`
        +`${R.ls>0?` (비나사 ${f1(R.ls)} + 불완전 나사 2p 제외)`:``}`:``)+`<br>`
      +`가정 물림 = min(호칭경 × ${LE_START.toFixed(1)} = ${f1(LE_START*R.d)}, 적합 기준 ${f1(R.LeOk)}`
      +`${R.LeReach!=null?`, 도달 가능 ${f1(R.LeReach)}`:``}) = <b>${f1(R.LeAssume)} mm</b>`
      +(R.limited
        ? `<br><span class="bad">이 물림으로는 뽑힘 안전율 ${STRIP_SF.toFixed(1)}을 못 지키므로 축력을 `
          +`<b>${f0(R.Feff)} N</b>으로 하향 제한했습니다${R.reachLimited?` — 볼트 길이가 토크를 결정한 경우입니다`:``}.</span>`
        : `<br>이 물림이면 뽑힘 안전율 ${STRIP_SF.toFixed(1)}을 만족하므로 축력을 깎지 않았습니다.`)
      +`<br><span class="mut">호칭경 1배는 규격값이 아니라 시작값입니다. 실제 물림이 이보다 얕으면 토크도 더 낮아야 합니다 — 실제 물림을 넣으면 이 가정이 사라집니다.</span>`
      +srcTag("iso261","own"));
  }else if(R.noReach){
    b.push(`<span class="st">${sn()} · 나사산 뽑힘</span>`
      +`<span class="bad">물릴 나사부가 0 mm — 뽑힘 검토가 아니라 체결 자체가 성립하지 않습니다.</span><br>`
      +(R.shortCs
        ? `접시 머리 높이 ${f1(R.headH)} mm보다 짧은 볼트라 머리 밑 원통부가 없습니다.`
        : R.pend
        ? (R.pend.grip!=null
            ? `볼트 길이 ${R.len} mm가 판재 두께 ${f1(R.pend.grip)} mm를 넘지 못해 볼트 끝이 판재 안에 있습니다. `
              +`맞춰 둔 물림 ${f1(R.pend.Le)} mm는 길이를 늘리면 돌아옵니다.`
            : `볼트 길이 ${R.len} mm 안에 맞춰 둔 물림 ${f1(R.pend.Le)} mm가 들어가지 않습니다.`)
        : `비나사부 ${f1(R.ls)} mm + 불완전 나사 2p ${f1(2*R.p)} mm가 머리 밑 길이 `
          +`${R.Lu!=null?f1(R.Lu):"—"} mm를 다 씁니다.`)
      +`<br><span class="mut">걸 수 있는 축력이 0이므로 권장 토크를 내지 않습니다.</span>`
      +srcTag("iso261","own"));
  }
  if(R.Db){
    const pgStd=PG_VDI.has(S.mat);
    const seat=seatSrc(R.H);
    /* 좌면 지름 출처와 한계 면압 출처는 별개다 — 예전에는 한 배지로 뭉쳐 있어서
       면압이 규격 대응이면 좌면 지름도 규격값인 것처럼 보였다. */
    const SG=R.SG, wasOn=SG.wOD>0;
    const seatKey=R.washerOn?(WASHER[R.washer].spring?"din127":"iso7089"):seat.key;
    const wName=R.washerOn?(WASHER[R.washer].spring?"DIN 127 B 스프링 와셔":(R.washer==="wide"?"ISO 7093 대형 와셔":"ISO 7089 평와셔")):"SEMS 일체 와셔";
    const spread=wasOn?SG.dwH+1.6*SG.wT:null;
    b.push(`<span class="st">${sn()} · 좌면 면압</span>`
      +(wasOn
        ? `하중 확산 지름 = min(머리 좌면 ${f2(SG.dwH)} + 1.6 × 와셔 두께 ${f1(SG.wT)}, 와셔 외경 ${f1(SG.wOD)}) = <b>${f1(R.Db)} mm</b>`
          +(spread>SG.wOD?` <span class="mut">(와셔 외경에서 잘림)</span>`:``)
        : `좌면 지름 dw ${f2(R.Db)} mm`)+`<br>`
      +`p = ${f0(R.Fhi)} N ÷ π/4·(${f1(R.Db)}² − 구멍 ${f1(HOLE_R*R.d)}²) = <b>${fmtCmp(R.pBear,0,[0.85*R.M.pG,R.M.pG])} MPa</b> / 한계 ${R.M.pG} MPa `
      +`<span class="${R.pRatio>1?"bad":R.pRatio>0.85?"wr":"good"}">(${pctCmp(R.pRatio,[0.85,1.0])})</span>`
      +`<br><span class="mut">축력 상한값으로 보수 검토. 좌면 지름은 ${seat.txt} 기준`
      +(wasOn?` — ${wName}는 두께만큼만 하중을 퍼뜨린다고 봅니다. 확산식 d<sub>W</sub> + 1.6·h<sub>S</sub>는 `
        +`VDI 2230 Teil 1의 와셔 근사로 적용했고 원표 대조가 필요합니다. 외경 전체가 닿는다고 보면 얇은 대형 와셔에서 면압이 크게 낙관적으로 나옵니다.`
        +(R.pHW!=null?`<br>머리-와셔 면압 ${f0(R.Fhi)} N ÷ π/4·(${f2(SG.dwH)}² − ${f2(SG.dIn)}²) = <b>${Math.round(R.pHW)} MPa</b> — `
          +`와셔 경도(ISO 7089 200HV / 300HV)에 따라 한계가 달라 판정하지 않습니다. 고강도 볼트에는 경화 와셔(300HV)를 쓰세요.`:``)
        :`.`)
      +`${R.washerOn&&WASHER[R.washer].spring?" 눌린 스프링 와셔는 나선이 펴진 자리라 접촉이 고르지 않습니다 — 이 면적은 낙관적인 쪽입니다.":""}<br>`
      +(pgStd
        ? `한계 면압 ${R.M.pG} MPa는 VDI 2230 수록 재질(${R.M.label})과 대응합니다.`
        : `<span class="wr">한계 면압 ${R.M.pG} MPa는 VDI 2230 수록 재질과 직접 대응하지 않는 외삽값입니다 — 원표 대조 필요.</span>`)
      +`</span>`
      +srcTag(...new Set(["vdi",seatKey,...(pgStd?[]:["own"])])));
  }else{
    b.push(`<span class="st">${sn()} · 좌면 면압</span><span class="wr">${R.H.cone?"접시머리 원추 좌면 — 미검토":"좌면 형상 미정"}</span>`
      +(R.H.cone&&R.dLoad
        ? `<br><span class="mut">원추 좌면은 면압 분포를 이 모델로 다룰 수 없어 판정하지 않습니다. `
          +`단, 부재 강성(δP)에는 하중이 판재로 퍼지기 시작하는 원이 필요하므로 `
          +`ISO 10642 이론 머리 지름 <b>${f1(R.dLoad)} mm (2.24d)</b>를 씁니다 — 면압 미검토와 별개의 가정입니다.</span>`
          +srcTag("iso10642","own")
        : ``));
  }
  /* 비나사부를 입력했을 때만 — 그립 기하와 탄성 계산의 근거 */
  if(R.ls>0){
    let s=`<span class="st">${sn()} · 비나사부 · 체결 두께</span>`;
    if(R.Lu==null||!R.hasLe||!R.shankOn){
      s+=`<span class="wr">${R.Lu==null?"볼트 길이 미지정":!R.hasLe?"Le 미설정":"샹크가 들어갈 구간 0 이하"} — 검토 불가</span>`;
    }else{
      s+=`체결 두께 Lk = ${R.len} − Le ${f1(R.Le)} = <b>${f1(R.Lk)} mm</b>`
        +(R.H.cone
          ? `<br><span class="mut">접시는 머리가 판재에 잠기므로 카운터싱크 ${f1(R.headH)} mm도 판재 두께의 일부입니다 — `
            +`호칭 길이에서 머리를 빼지 않습니다.</span>`
          : ``)
        +`<br>그중 볼트 원통부가 지나는 구간 = <b>${f1(R.Lbore)} mm</b>`
        +(R.H.cone?` <span class="mut">(Lk − 카운터싱크 ${f1(R.headH)})</span>`:` <span class="mut">(= Lk)</span>`)+`<br>`
        +`비나사부 ${f1(R.ls)} + 불완전 나사 2p ${f1(2*R.p)} = ${f1(R.ls+2*R.p)} mm `
        +`<span class="${R.ls+2*R.p>R.Lbore?"bad":"good"}">(여유 ${f1(R.Lbore-R.ls-2*R.p)} mm)</span>`;
      if(R.dS){
        s+=`<br>볼트 컴플라이언스 δS = <b>${(R.dS*1e6).toFixed(2)}</b> ×10⁻⁶ mm/N `
          +`<span class="mut">(머리 + 비나사부 ${f1(Math.min(R.ls,R.Lbore))} + 미물림 나사 ${f1(R.lg)} + 물림부)</span>`;
      }
      if(R.dP){
        s+=`<br>부재 컴플라이언스 δP = <b>${(R.dP*1e6).toFixed(2)}</b> ×10⁻⁶ mm/N `
          +`<span class="mut">(하중 도입 지름 ${f1(R.dLoad)} mm)</span> · `
          +`하중계수 Φ = δP/(δS+δP) = <b>${(R.phi*100).toFixed(0)}%</b><br>`
          +`이완 손실 F_Z = f_Z ${(FZ_UM+(R.washerOn?FZ_UM_W:0)).toFixed(1)} µm ÷ (δS+δP) = `
          +`<b>${f0(R.Fz)} N</b> = 축력의 ${(R.embedCalc*100).toFixed(1)}% `
          +(R.embedCapped
            ? `<span class="wr">(모델 상한 50%에 걸렸습니다 — 이 형상은 탄성 이완 모델의 적용 범위 밖입니다)</span>`
            : `<span class="mut">(고정값 ${(EMBED*100).toFixed(0)}% 대비)</span>`)
          +`<br><span class="mut">각도법 참고 — 밀착 후 필요 회전각 약 <b>${R.turnDeg.toFixed(0)}°</b> `
          +`(볼트 신장 + 부재 압축 + 샹크 비틀림). 토크법에는 쓰이지 않는 참고값입니다.</span>`;
      }
      s+=`<br><span class="mut">해석 수준 <b>${SLV_SEG.find(o=>o.v===R.slv).label}</b> — `
        +(R.useEmbed?`이완 손실에 반영 중`:`기하 검사만 반영, 이완은 ${(EMBED*100).toFixed(0)}% 고정 유지`)
        +(R.usePhi?` · 하중계수도 반영 중`:``)+`.<br>`
        +`δS는 VDI 2230의 구간 분해를, δP는 Rötscher 30° 압축 원추(Shigley)를 씁니다 — `
        +`VDI의 대체 원통식은 접합면 외경 D_A에 따라 분기하므로 채택하지 않았습니다. `
        +(R.H.cone
          ? `접시머리는 좌면 면압을 판정하지 않지만 δP에는 하중 도입 원이 필요해 `
            +`<b>ISO 10642 이론 머리 지름 2.24d</b>를 썼습니다 — 원추 접촉을 평좌면으로 치환한 가정입니다. `
          : ``)
        +`f_Z ${FZ_UM} µm은 원표 대조가 필요한 가정값입니다.</span>`
        +srcTag("vdi","roet",R.H.cone?"iso10642":"iso4762","own");
    }
    b.push(s);
  }
  if(R.Freq!==null){
    const need=S.loadType==="axial"
      ? `필요 축력 = ${SF_AXIAL} × ${f0(S.load)} N`
      : `필요 축력 = ${SF_SHEAR} × ${f0(S.load)} ÷ μ ${MU_JOINT}`;
    const ldR=R.FservMin/R.Freq;
    b.push(`<span class="st">${sn()} · 작용 하중 대비</span>`
      +`<span class="mut">볼트 <b>1개</b>·접합면 <b>1개</b>가 받는 하중 기준입니다. 조인트 전체 하중을 넣으면 `
      +`볼트 개수만큼 결과가 틀립니다 — 나눠서 넣으세요.</span><br>${need} = <b>${f0(R.Freq)} N</b><br>`
      +`산포 하한 축력 ${f0(R.Flo)} N의 이완 후 잔존 = `
      +(R.useEmbed?`${f0(R.Flo)} − F_Z ${f0(R.embedCalc*R.Feff)}`:`${f0(R.Flo)} × (1 − ${(EMBED*100).toFixed(0)}%)`)
      +` = ${f0(R.FservMin)} N `
      +`<span class="${ldR<1?"bad":ldR<1.2?"wr":"good"}">(${fmtCmp(ldR,2,[1.0,1.2])}배)</span>`
      +`<br><span class="mut">같은 토크라도 마찰이 높게 나온 볼트는 하한 축력까지만 들어가므로, 클램프력 검토는 하한에서 합니다(VDI의 F<sub>M,min</sub>). `
      +`공칭 축력 기준이면 ${f0(R.Fserv)} N입니다.</span>`
      /* F_SA·sigMax는 축방향 하중에서만 구한다 — 횡하중은 외력이 축방향이 아니라 Φ와 무관하다.
         usePhi만 보고 열면 전단 + 해석수준 "하중 계수" 조합에서 null.toFixed로 죽는다. */
      +(R.usePhi&&R.sigRedB!=null?`<br>외력 중 볼트 분담 F_SA = Φ × ${f0(S.load)} = <b>${f0(R.Fsa)} N</b> → `
        +`σz = (${f0(R.Fserv)} + ${f0(R.Fsa)}) ÷ As = ${R.sigMax.toFixed(0)} MPa, `
        +`σred,B = √(σz² + 3(${K_TAU}τ)²) = ${R.sigRedB.toFixed(0)} MPa = 항복의 ${pctCmp(R.sigRedB/R.C.sy,[0.9,1.0])}`
        +`<br><span class="mut">사용 상태(VDI 2230): 체결 때의 비틀림이 일부 풀린 것으로 보고 k<sub>τ</sub> ${K_TAU}를 씁니다.</span>`:``)
      +`<br><span class="mut">`
      +(R.useEmbed?`이완 손실은 비나사부 기반 탄성 계산값입니다. `
                  :`이완 손실 ${EMBED*100}%는 자체 설정값입니다 (VDI 2230은 표면거칠기·강성으로 산출). `)
      +`안전율 ${SF_AXIAL}·${SF_SHEAR}는 자체 설정값입니다.`
      +(S.loadType==="axial"&&R.usePhi?` 하중 도입계수 n은 알 수 없어 검토마다 보수 쪽을 씁니다 — `
        +`분리 검토는 n = 0(외력 전량이 클램프력을 깎음), 볼트 분담은 n = 1(Φ 전량).`:``)
      +(S.loadType==="shear"?` 접합면 마찰 μ ${MU_JOINT}는 VDI 2230의 건조 강재 범위(0.10~0.15) <b>상한</b>이라 낙관적인 쪽입니다.`:"")
      +`</span>`
      +srcTag("own","vdi"));
  }
  b.push(`<span class="st">${sn()} · 필요 최소 물림</span>Le,min = <b>${f1(R.LeMin)} mm</b> = ${f2(R.LeMin/R.d)}d`
    +(R.LeReach!=null
      ? `<br>볼트 길이로 도달 가능한 최대 물림 = <b>${f1(R.LeReach)} mm</b> `
        +`<span class="${R.LeReach<R.LeMin?"bad":R.LeReach<R.LeOk?"wr":"good"}">`
        +(R.LeReach<R.LeMin?`(최소에 미달 — 볼트가 짧습니다)`
         :R.LeReach<R.LeOk?`(적합 기준 ${f1(R.LeOk)} mm에 미달)`
         :`(적합 기준 ${f1(R.LeOk)} mm까지 여유 있음)`)+`</span>`
      : ``)
    +`<br><span class="mut">뽑힘 모델을 "볼트가 먼저 파단"하는 조건으로 역산한 값이라 근거 등급도 뽑힘 항목과 같습니다. `
    +(R.H.fu<1?`볼트 파단 하중에 머리 내력 계수 ${R.H.fu.toFixed(2)}를 적용했으므로 예상 파단 토크와 기준이 일치합니다.`
             :`볼트 파단 하중은 Fu 그대로입니다.`)+`</span>`
    +srcTag("iso261","own"));

  const legend=SRC_TIER.map(x=>
    `<div class="lg-row"><i class="src t${x.t}">${x.star}</i>`
    +`<span><b>${esc(x.name)}</b> <span class="mut">${esc(x.ex)}</span></span></div>`).join("");
  /* 출처 목록 — 배지 title은 터치에서 안 열리므로 설명을 항상 보이게 둔다 */
  const gloss=Object.keys(SRC)
    .sort((a,b)=>SRC[a].t-SRC[b].t)
    .map(k=>`<div class="lg-row"><i class="src t${SRC[k].t}">${esc(SRC[k].label)}</i>`
      +`<span class="mut">${esc(SRC[k].note)}</span></div>`).join("");
  $("basis").innerHTML=b.join("<hr>")
    +`<hr><div class="src-legend"><span class="st">근거 등급</span>${legend}`
    +`<div class="src-gloss"><span class="st">출처 목록</span>${gloss}</div>`
    +`<p class="lg-note">치수·재료 물성은 공식 규격에서, 응력·면압 판정은 VDI 2230에서 옵니다. `
    +`반면 <b>대표식 T = K·F·d는 업계 관행</b>이고, 판정을 실제로 좌우하는 보정계수 `
    +`${KNOCK}·머리 형상 계수·안전율 ${STRIP_SF.toFixed(1)}은 규격 근거가 없는 자체값입니다. `
    +`설계 승인 문서에 인용할 때는 이 구분을 그대로 옮겨 주세요.</p></div>`;
}

/* ══════════════════════════════════════════════════════════
   실측 대조 — 행별 재질 고정. 미상은 범위로 표기하고 편차 계산 안 함
   ══════════════════════════════════════════════════════════ */
/* 사내 실측 대조 표 — 현재 호칭경의 시험 행만. 파단까지 간 행은 예상값·편차를, 재질 미상은
   S45C~SS400 범위만 보이고, 아래에 사내 권장 토크 비교(ownCompare)와 가정 항목 경고를 붙인다 */
function fillMeas(){
  if(!R)return;
  /* 시트에는 파단까지 간 행과 권장 토크만 산정한 행이 섞여 있다.
     파단 대조 표에는 앞의 것만 올리고, 뒤의 것도 권장 토크 비교에는 쓴다. */
  const same=MEAS.filter(m=>m.d===R.d);
  const rows=same.filter(m=>m.T!=null), tb=$("measBody");
  $("measCnt").textContent=same.length?rows.length+" / "+same.length+"건":"—";
  tb.innerHTML="";
  if(!rows.length){
    tb.innerHTML=`<tr><td colspan="5" class="mut" style="text-align:center;padding:18px">`
      +(same.length?`M${R.d} 시험 ${same.length}건 — 파단까지 간 행은 없습니다`
                   :`M${R.d} 시험 데이터 없음`)+`</td></tr>`;
    $("measSumm").textContent=""; $("measWarn").innerHTML=ownCompare(same); return;
  }
  const devs=[]; let unknown=0, assumed=0; const html=[];
  MEAS.forEach((m,i)=>{
    if(m.d!==R.d||m.T==null)return;
    const q=MEAS_PRED[i];
    if(q.gaps.length)assumed++;
    /* 기록이 없어 가정으로 채운 항목을 행마다 그대로 적는다 — 재질만 경고하고
       강도구분·체결조건을 조용히 12.9·K0.20으로 두면 편차를 잘못 읽게 된다 */
    const head=`<td>${m.use}<br><span class="mut" style="font-size:11px">${HEAD[m.head].label} · `
      +(m.mat||(q.boltGov?"재질 미상 — 볼트 지배라 무관":"재질 미상"))
      +(q.gaps.length?`<br>가정: ${q.gaps.join(" · ")}`:"")+`</span></td>`
      +`<td class="mut">${f1(m.Le)}</td><td><b>${m.T.toFixed(2)}</b></td>`;
    if(q.known){
      devs.push(q.dev);
      const cl=Math.abs(q.dev)<20?"d-ok":Math.abs(q.dev)<40?"d-mid":"d-bad";
      html.push(`<tr>${head}<td class="mut">${sig3(q.T)}</td><td class="${cl}">${q.dev>0?"+":""}${q.dev.toFixed(0)}%</td></tr>`);
    }else{
      unknown++;
      html.push(`<tr>${head}<td class="mut">${sig3(q.lo)}~${sig3(q.hi)}</td><td class="mut">산출 불가</td></tr>`);
    }
  });
  tb.innerHTML=html.join("");
  if(devs.length){
    const avg=devs.reduce((a,b)=>a+b,0)/devs.length;
    /* 부호를 보여주는 게 크기보다 중요하다 — 예상이 실측보다 낮으면 모델이 보수적이라
       안전 쪽이고, 높으면 파단을 낙관하고 있다는 뜻이라 성격이 다르다. */
    $("measSumm").innerHTML=`대조 가능한 ${devs.length}건 평균 편차 <b>${avg>0?"+":""}${avg.toFixed(0)}%</b> `
      +`<span class="mut">(${avg<0?"예상이 실측보다 낮음 — 보수적":"예상이 실측보다 높음 — 파단을 낙관"})</span>. `
      +`실측은 ${MEAS_N}회 평균입니다. 예상 파단은 원리적으로 정밀도가 낮으므로 ±20~40%는 정상 범위입니다.`;
  }else $("measSumm").textContent="";
  const notes=[];
  if(unknown)
    notes.push(`<b>${unknown}건은 행별 모재가 기록되어 있지 않습니다.</b> 예상값을 S45C~SS400 범위로만 표시하고 편차는 계산하지 않았습니다. `
      +`알루미늄이면 값이 절반 이하로 내려가 결론이 완전히 뒤집힙니다.`);
  if(assumed)
    notes.push(`<b>${assumed}건은 재질 외에도 강도구분·체결 조건이 기록되지 않아 `
      +`${MEAS_ASSUME.cls} · 마찰 ${KF[MEAS_ASSUME.k].label}(μ ${KF[MEAS_ASSUME.k].mu})로 가정했습니다.</b> `
      +`강도구분 가정은 볼트 지배 구간에서 파단 하중을 최대 1.5배까지, 체결 조건은 K를 통해 토크를 직접 흔듭니다. `
      +`행마다 무엇을 가정했는지는 위 표에 적었습니다.`);
  if(notes.length)
    notes.push(`<b>행별 재질·강도구분·체결 조건, 그리고 파괴 모드 기록이 이 시험의 가장 시급한 보완 사항입니다.</b>`);
  $("measWarn").innerHTML=ownCompare(same)+notes.join(" ");
}

/* 사내 권장 체결 토크와 앱 권장 토크를 나란히 둔다.
   파단 대조는 "모델이 파괴를 맞히나"를 보지만, 실제로 현장이 쓰는 숫자와 맞는지는
   이쪽이 답한다 — 마찰계수를 바꾼 뒤 이 줄이 검증 화면 역할을 한다. */
function ownCompare(same){
  if(!R)return "";
  /* 머리 형상이 다르면 권장 토크가 절반까지 갈리므로 같은 머리끼리만 비교한다.
     호칭경만 맞춰 묶으면 접시와 표준이 섞여 범위가 무의미해진다. */
  const rows=same.filter(m=>m.own!=null&&m.head===S.head);
  if(!rows.length){
    const other=same.filter(m=>m.own!=null);
    return other.length
      ? `<p style="margin:0 0 10px" class="mut">M${R.d} 사내 시험은 ${[...new Set(other.map(m=>HEAD[m.head].label))].join("·")}만 있어 `
        +`현재 머리 형상(${HEAD[S.head].label})과 직접 비교할 수 없습니다.</p>`
      : "";
  }
  const o=rows.map(m=>m.own);
  const lo=Math.min.apply(null,o), hi=Math.max.apply(null,o);
  const mid=o.slice().sort((a,b)=>a-b)[Math.floor(o.length/2)];
  const gap=(R.Trec/mid-1)*100, near=Math.abs(gap)<=15;
  /* 물릴 나사부가 없으면 앱 권장 토크가 없다 — "0.00 N·m (−100%)"로 비교하지 않는다 */
  const app = R.Trec>0
    ? ` · 현재 설정의 앱 권장 <b>${sig3(R.Trec)} N·m</b>${leAssumed()?` (물림 ${f1(R.LeShow)} mm 가정)`:""} `
      +`<span class="${near?"good":"wr"}">(${gap>0?"+":""}${gap.toFixed(0)}%)</span>`
    : ` · <span class="wr">현재 설정은 물릴 나사부가 없어 앱 권장 토크가 없습니다</span>`;
  return `<p style="margin:0 0 10px"><b>사내 권장 체결 토크</b> — M${R.d} ${HEAD[S.head].label} ${o.length}건 `
    +(lo===hi?`<b>${sig3(lo)} N·m</b>`:`<b>${sig3(lo)} ~ ${sig3(hi)} N·m</b> (중앙 ${sig3(mid)})`)
    +app
    +(R.limited&&R.Trec>0?` <span class="wr">— 앱은 뽑힘 여유를 지키려 토크를 하향 제한한 상태입니다</span>`:``)+`. `
    +`<span class="mut">사내 값은 시트 산정값의 90%이고 강도구분·모재가 적혀 있지 않습니다 — `
    +`앱 설정(${R.cls} · ${MAT[S.mat].label} · ${KF[S.k].label})과 조건이 다르면 그만큼 벌어집니다.</span></p>`;
}

/* ══════════════════════════════════════════════════════════
   바텀시트
   ══════════════════════════════════════════════════════════ */
let sheetMode=null, sheetPrev=null;
/* 선택 시트 — 모바일은 바텀시트, 데스크톱(900px+)은 중앙 모달(CSS가 결정).
   mode: mat 모재 · head 머리 · k 체결 조건 · washer 와셔 · lock 고정제. 고르면 S를 바꾸고 닫고 render */
function openSheet(mode){
  sheetMode=mode;
  sheetPrev=document.activeElement;             // 닫을 때 돌려줄 포커스
  const body=$("sheetBody");
  body.innerHTML="";
  $("sheetTitle").textContent={mat:"탭 모재",head:"머리 형상",k:"체결 조건",washer:"와셔",lock:"나사 고정제"}[mode];
  const opt=(on,t,d,cb)=>{
    const b=document.createElement("button");
    b.className="opt"+(on?" on":"");
    b.innerHTML=`<span><span class="t">${esc(t)}</span>${d?`<span class="d">${esc(d)}</span>`:""}</span>
      <svg class="tk" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`;
    b.onclick=cb; body.appendChild(b);
  };
  const strip=t=>body.insertAdjacentHTML("beforeend",
    `<div class="warn-strip"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 8v5M12 16.5v.2"/><circle cx="12" cy="12" r="9"/></svg>${t}</div>`);

  if(mode==="mat"){
    strip("알루미늄은 필요 물림 깊이가 강재의 약 2배이고 한계 면압도 낮습니다. 실제 재질로 반드시 바꾸세요.");
    Object.entries(MAT).forEach(([k,v])=>opt(S.mat===k,v.label,v.desc+" · σu "+v.su+" / 한계면압 "+v.pG+" MPa",
      ()=>{S.mat=k;S.matPicked=true;closeSheet();render();}));
  }else if(mode==="head"){
    strip("접시·버튼은 머리 내력 80%가 규격값(ISO 10642), 조임 축력 52%는 제조사 공표값입니다. "
         +"저두 0.50은 사내 파단 시험 1점에 맞춘 자체값이라 근거가 가장 얇습니다. "
         +"규격은 강도구분을 제한하지 않으므로 선택한 등급을 낮추지 않습니다.");
    Object.entries(HEAD).forEach(([k,v])=>opt(S.head===k,v.full,v.note,
      ()=>{pickHead(k);closeSheet();render();}));
  }else if(mode==="k"){
    strip("마찰계수 μ는 VDI 2230 표 A5 등급값입니다. 등급 폭이 넓어 토크가 ±30%까지 갈리므로 "
         +"실제 표면 상태로 고르세요 — 방청유가 남아 있는 볼트에 건식 값을 쓰면 과체결됩니다.");
    Object.entries(KF).forEach(([k,v])=>opt(S.k===k,v.label,v.desc,()=>{S.k=k;S.kPrev=null;closeSheet();render();}));
  }else if(mode==="lock"){
    strip("수치는 Henkel TDS 공칭값(M10·강재·24h·ISO 10964)입니다. 실제 제품 TDS로 반드시 대조하세요. "
         +"고정제를 고르면 체결 조건도 건식에서 '나사 고정제'(μ "+KF.lock.mu+")로 함께 바뀝니다.");
    Object.entries(LOCK).forEach(([k,v])=>opt(S.lock===k,v.full,
      v.bk>0?v.desc+" · M10 이탈 "+v.bk+" · 프리베일 "+v.pv+" N·m ("+v.src+")":v.desc,
      ()=>{const c=pickLock(k);closeSheet();render();
        if(c)toast("체결 조건도 함께 바뀌었습니다: "+KF[c].label);}));
  }else if(mode==="washer"){
    strip("연질 모재(알루미늄·SPCC·수지)에 고강도 볼트를 쓰면 와셔 없이는 좌면이 함몰됩니다. "
         +"스프링 와셔는 치수만 반영합니다 — 적정 축력에서는 눌려 평와셔와 같아지고 이완을 막지 못합니다.");
    Object.entries(WASHER).forEach(([k,v])=>opt(S.washer===k,v.label,v.desc,()=>{S.washer=k;closeSheet();render();}));
  }
  const sh=$("sheet");
  $("scrim").classList.add("on"); sh.classList.add("on");
  sh.removeAttribute("aria-hidden"); sh.removeAttribute("inert");
  document.body.style.overflow="hidden";
  /* 포커스를 시트 안으로 옮기지 않으면 키보드·스크린리더 사용자에게는 시트가
     열렸다는 사실도, 안의 항목도 닿지 않는다. 선택된 항목부터 잡아 준다. */
  const first=body.querySelector(".opt.on")||body.querySelector(".opt")||$("sheetX");
  try{first.focus({preventScroll:true});}catch(_){try{first.focus();}catch(__){}}
}
/* 시트 닫기 — 모달 속성 되돌리고, 시트를 연 버튼으로 포커스를 돌려준다 */
function closeSheet(){
  const sh=$("sheet");
  $("scrim").classList.remove("on"); sh.classList.remove("on");
  sh.setAttribute("aria-hidden","true"); sh.setAttribute("inert","");
  document.body.style.overflow=""; sheetMode=null; sh.style.transform="";
  const back=sheetPrev; sheetPrev=null;
  if(back&&back.focus)try{back.focus({preventScroll:true});}catch(_){}
}
/* 시트를 연 행으로 포커스가 돌아가야 하므로 열기 버튼 자신이 sheetPrev가 된다 */
document.querySelectorAll("[data-sheet]").forEach(b=>b.onclick=()=>openSheet(b.dataset.sheet));
$("scrim").onclick=closeSheet; $("sheetX").onclick=closeSheet;
/* 시트가 열려 있을 때 키보드 — Esc 닫기, Tab은 시트 안에서만 돈다 */
document.addEventListener("keydown",e=>{
  if(!sheetMode)return;
  if(e.key==="Escape"){closeSheet();return;}
  /* 포커스 트랩 — 시트가 모달(aria-modal)이라고 선언했으면 실제로 갇혀야 한다 */
  if(e.key!=="Tab")return;
  const f=[...$("sheet").querySelectorAll("button")].filter(el=>el.offsetParent!==null);
  if(!f.length)return;
  const first=f[0], last=f[f.length-1], a=document.activeElement;
  if(e.shiftKey&&(a===first||!$("sheet").contains(a))){last.focus({preventScroll:true});e.preventDefault();}
  else if(!e.shiftKey&&(a===last||!$("sheet").contains(a))){first.focus({preventScroll:true});e.preventDefault();}
});

/* 시트 손잡이를 아래로 끌어 닫기 — 90px 넘게 내리면 닫고, 아니면 제자리로 */
(function swipe(){
  const g=$("grab"), sh=$("sheet"); let sy=0,drag=false,dy=0;
  g.addEventListener("pointerdown",e=>{drag=true;sy=e.clientY;dy=0;sh.style.transition="none";
    try{g.setPointerCapture(e.pointerId)}catch(_){} e.preventDefault();});
  window.addEventListener("pointermove",e=>{if(!drag)return;dy=Math.max(0,e.clientY-sy);
    sh.style.transform="translateY("+dy+"px)";},{passive:true});
  const end=()=>{if(!drag)return;drag=false;sh.style.transition="";
    if(dy>90)closeSheet(); else sh.style.transform="";};
  window.addEventListener("pointerup",end); window.addEventListener("pointercancel",end);
})();

/* ══════════════════════════════════════════════════════════
   기타 인터랙션
   ══════════════════════════════════════════════════════════ */
/* 아코디언(계산 근거·모델 한계·실측 대조·길이 설명) 열고 닫기 — aria-expanded도 함께 */
document.querySelectorAll("[data-acc]").forEach(b=>{
  b.onclick=()=>{const a=$(b.dataset.acc);a.classList.toggle("open");
    b.setAttribute("aria-expanded",a.classList.contains("open"));};
});
let toastT=null;
/* 하단 알림 — 1.9초 뒤 사라진다 */
function toast(msg){
  const t=$("toast"); t.textContent=msg; t.classList.add("on");
  clearTimeout(toastT); toastT=setTimeout(()=>t.classList.remove("on"),1900);
}
/* 권장 토크 숫자를 누르면 "12.3 N·m" 꼴로 복사 — Clipboard API, 막히면 textarea + execCommand */
$("copyBtn").onclick=async()=>{
  /* 화면에 권장 토크가 없으면(사양 오류·축력 0) 복사할 숫자도 없다 — "0.00"이나 직전 값을 내보내지 않는다 */
  if(!R||!(R.Trec>0)){toast("복사할 권장 토크가 없습니다");return;}
  /* 가정값은 붙여 넣은 곳에서도 가정값으로 읽혀야 한다 */
  const txt=sig3(R.Trec)+" N·m"+(leAssumed()?" (물림 "+f1(R.LeShow)+" mm 가정)":"");
  try{await navigator.clipboard.writeText(txt);toast(txt+" 복사됨");}
  catch(e){
    const ta=document.createElement("textarea");
    ta.value=txt; ta.style.position="fixed"; ta.style.opacity="0";
    document.body.appendChild(ta); ta.select();
    try{document.execCommand("copy");toast(txt+" 복사됨");}catch(_){toast("복사할 수 없습니다");}
    document.body.removeChild(ta);
  }
  if(navigator.vibrate)try{navigator.vibrate(8)}catch(e){}
};
/* 머리 표기는 문자열이 말할 때만 바뀐다 — 여기서 headAuto를 켜면 직접 고른 머리가
   한 글자 편집에 '표준'으로 돌아간다(render의 머리 결정 참고) */
$("spec").addEventListener("input",e=>{S.spec=e.target.value;render();});
$("spec").addEventListener("focus",e=>e.target.select());
/* 사양 입력칸 지우기 */
$("clearBtn").onclick=()=>{S.spec="";$("spec").value="";$("spec").focus();render();};
/* 숫자 입력 — type=number는 "1,000"·"2,5"를 빈 값으로 넘겨 하중 검토가 조용히 사라졌다.
   텍스트로 받아 쉼표를 직접 읽고, 읽을 수 없으면 0으로 바꾸되 그 사실을 칸 아래에 보인다.
   thousands=true면 "1,000" 꼴(3자리 묶음)을 천 단위로, 그 외 쉼표는 소수점으로 읽는다. */
function readNum(str,thousands){
  const t=String(str==null?"":str).trim().replace(/\s/g,"");
  if(!t)return {v:0,ok:true};
  const u=(thousands&&/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) ? t.replace(/,/g,"") : t.replace(",",".");
  if(!/^(\d+\.?\d*|\.\d+)$/.test(u))return {v:0,ok:false};
  return {v:parseFloat(u),ok:true};
}
/* 숫자 입력칸 아래 오류 문구 표시(ok=false)·숨김(ok=true) */
function numErr(id,ok,msg){ const e=$(id); e.hidden=ok; e.textContent=ok?"":msg; }
/* 작용 하중 입력 [N] — 천 단위 쉼표 허용. 값이 들어오면 하중 종류가 미입력일 때 축방향으로 켠다 */
$("load").addEventListener("input",e=>{
  const r=readNum(e.target.value,true);
  numErr("loadErr",r.ok,"숫자로 읽을 수 없습니다 — 하중 검토를 하지 않습니다 (예: 1500 · 1,500)");
  S.load=r.v;
  if(S.load>0&&S.loadType==="none")S.loadType="axial";
  render();
});
/* 하중 검토 해제 */
$("loadClr").onclick=()=>{S.loadType="none";S.load=0;$("load").value="";numErr("loadErr",true);render();};
/* 비나사부 길이 입력 [mm] — 쉼표는 소수점으로 읽는다 */
$("shank").addEventListener("input",e=>{
  const r=readNum(e.target.value,false);
  numErr("shankErr",r.ok,"숫자로 읽을 수 없습니다 — 비나사부를 0으로 봅니다 (예: 12 · 12.5)");
  S.shank=r.v;
  /* 나사부가 짧아졌으면 물림을 그 안으로 당긴다 — 없는 나사산에 물릴 수는 없다 */
  if(S.Le>0)setLe(S.Le);
  render();
});
/* 비나사부 검토 해제 */
$("shankClr").onclick=()=>{S.shank=0;$("shank").value="";numErr("shankErr",true);render();};
/* 볼트 길이 슬라이더 켜기/끄기 */
$("lenTgl").onclick=()=>{
  S.lenSlider=!S.lenSlider;
  render();
  /* 숨어 있던 동안은 폭이 0이라 썸 위치를 못 잡는다 — 펼친 뒤 다시 재서 잡는다 */
  if(S.lenSlider)requestAnimationFrame(()=>updateSlider(true));
};

/* 스크롤하면 상단 바 아래 경계선을 보인다 */
const bar=$("bar");
addEventListener("scroll",()=>bar.classList.toggle("stuck",scrollY>4),{passive:true});
/* 폭이 바뀌면 캐시한 세그먼트·트랙 위치를 버리고 다시 잰다 */
addEventListener("resize",()=>{segsStale();updateSlider(true);buildSegs();updateQuickNav();});
/* 탭을 닫거나 백그라운드로 보낼 때는 디바운스를 기다리지 않고 바로 쓴다 */
addEventListener("pagehide",saveState);
document.addEventListener("visibilitychange",()=>{if(document.hidden)saveState();});

/* 시작 — 저장값 복원 → 입력칸에 되돌리기 → 첫 렌더 → 다음 프레임에 폭 측정 */
(function init(){
  loadState();
  /* 저장값을 화면 입력에도 되돌린다 — S만 채우면 입력칸이 빈 채로 어긋난다 */
  $("spec").value=S.spec;
  if(S.load>0) $("load").value=S.load;
  if(S.shank>0)$("shank").value=S.shank;
  render();
  /* 첫 렌더가 예약한 저장은 취소하고, 지금 상태를 기준으로 기억한다 — 이후 사용자가 바꾼 경우에만 저장된다 */
  clearTimeout(saveT); lastSaved=JSON.stringify(S);
  /* 최초 측정은 프레임 하나 뒤에 한 번 — 스타일이 다 앉은 뒤의 폭이어야 정확하다 */
  requestAnimationFrame(()=>{segsStale();buildSegs();updateSlider(true);updateQuickNav();});
})();
