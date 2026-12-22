/**
 * What a 콘티 dummy wears and what animal it is, read from the character's own words (이름·소개·외형·의상). No model is
 * asked: colour words and garment words are looked up, and whatever the text does not say falls back to the
 * character's marker colour. A guess that is wrong costs nothing but the drawing — the dummies are only a layout.
 */

export const QUAD_SPECIES = ["dog", "cat", "fox", "wolf", "rabbit", "bear", "tiger", "cow", "pig", "sheep", "horse", "deer"] as const;
export const SMALL_SPECIES = ["bird", "frog"] as const;
export type Species = (typeof QUAD_SPECIES)[number] | (typeof SMALL_SPECIES)[number] | "robot" | "";
export type HairStyle = "bald" | "short" | "bob" | "long" | "pigtails" | "ponytail" | "bun" | "curly" | "spiky";
export type DummyStyle = {
  species: Species;
  /** an animal's coat; "" = the species' own colour */
  fur: string;
  skin: string;
  hair: string;
  hairStyle: HairStyle;
  beard: "" | "full" | "moustache";
  glasses: boolean;
  hat: "" | "cap" | "brim" | "beanie";
  hatColor: string;
  /** what the upper body wears over or as its shirt */
  outfit: "shirt" | "vest" | "jacket" | "overalls" | "dress";
  top: string;
  /** the vest, jacket, overalls */
  over: string;
  shortSleeves: boolean;
  bottom: string;
  legs: "long" | "short" | "skirt";
  shoes: string;
  scarf: string;
  cape: string;
  bag: string;
};

const COLORS: [RegExp, string][] = [
  [/연두(?:색|빛)?/, "#9CCB5A"],
  [/하늘색|하늘빛|연파랑|연한 파란|sky blue|light blue/, "#86BFE6"],
  [/남색|네이비|군청|navy/, "#2B3A67"],
  [/청록(?:색)?|민트(?:색)?|teal|mint/, "#3FA79B"],
  [/적갈색|밤색|chestnut/, "#7A3F28"],
  [/베이지(?:색)?|크림색|아이보리|상아색|beige|cream/, "#E3D2AE"],
  [/카키(?:색)?|올리브(?:색)?|khaki|olive/, "#7C7A4B"],
  [/주황(?:색|빛)?|오렌지(?:색)?|orange/, "#E8822E"],
  [/분홍(?:색|빛)?|핑크(?:색)?|pink/, "#EE93B0"],
  [/보라(?:색|빛)?|자주색|purple|violet/, "#7F5BB5"],
  [/금발|금색|blonde?|golden/, "#E6BE55"],
  [/백발|은발|은색|silver/, "#D9DADC"],
  [/흑발/, "#26242A"],
  [/갈색|고동색|brown/, "#7B5134"],
  [/회색|잿빛|gr[ae]y/, "#8E9298"],
  [/빨간|빨강|빨갛|붉은|다홍|\bred\b/, "#CF4336"],
  [/노란|노랑|노랗|yellow/, "#F0C63C"],
  [/초록(?:색|빛)?|녹색|green/, "#4E9A51"],
  [/파란|파랑|파랗|푸른|blue/, "#3E78C9"],
  [/흰|하얀|하얗|백색|white/, "#F1F0EB"],
  [/검은|검정|까만|검푸른|black/, "#2A2B31"],
];

const HEAD = "머리(?!띠|핀)|단발|양갈래|포니테일|곱슬|금발|은발|백발|흑발|hair";
const BEARD = "수염|beard|moustache|mustache";
const HAT = "모자|캡|비니|두건|\\bhat\\b|\\bcap\\b|beanie";
const TOP = "티셔츠|셔츠|상의|스웨터|니트|블라우스|후드|윗옷|유니폼|잠옷|shirt|sweater|hoodie";
const VEST = "조끼|vest";
const JACKET = "재킷|자켓|점퍼|코트|가운|외투|jacket|coat";
const OVERALLS = "멜빵|오버올|overalls";
const DRESS = "원피스|드레스|한복|dress";
const BOTTOM = "반바지|바지|하의|청바지|레깅스|치마|스커트|pants|trousers|shorts|skirt|jeans";
const SHOES = "신발|운동화|부츠|장화|샌들|구두|슬리퍼|shoes|boots|sneakers|sandals";
const SCARF = "스카프|목도리|머플러|scarf";
const CAPE = "망토|케이프|cape|cloak";
const BAG = "배낭|책가방|백팩|backpack";
const SKIN = "피부|skin";
const NOUNS = [HEAD, BEARD, HAT, TOP, VEST, JACKET, OVERALLS, DRESS, BOTTOM, SHOES, SCARF, CAPE, BAG, SKIN, "눈동자|눈|안경|리본|장갑|양말|코|벨트|단추|eyes|glasses"].join("|");

/** the last colour named in a stretch of text */
function lastColor(text: string): string {
  // "검은색", "붉은색" hold the word 은색 (silver)
  const t = text.replace(/([검붉])은색/g, "$1은");
  let at = -1;
  let hex = "";
  for (const [re, c] of COLORS)
    for (const m of t.matchAll(new RegExp(re.source, "gi"))) {
      const end = m.index + m[0].length;
      if (end > at) [at, hex] = [end, c];
    }
  return hex;
}

/** "안경은 쓰지 않는다", "수염이 없다" */
const NOT = /^[^,.\n]{0,8}(?:없|않|안 (?:쓰|입|매|신))/;
const worn = (t: string, what: string) => [...t.matchAll(new RegExp(what, "gi"))].filter((m) => !NOT.test(t.slice(m.index + m[0].length)));

/** The colour a thing is said to have: named just before it ("노란 모자"), or just after ("머리는 갈색"). */
function colorOf(t: string, what: string): string {
  for (const m of worn(t, what)) {
    const before = t.slice(Math.max(0, m.index - 22), m.index).split(/[,.\n;]/).pop()!;
    // a word that belongs to another thing ends the stretch: "파란 눈과 갈색 머리"
    const own = lastColor(before.split(new RegExp(NOUNS, "i")).pop()!) || lastColor(m[0]);
    if (own) return own;
    const after = t.slice(m.index + m[0].length, m.index + m[0].length + 12).split(/[,.\n;]/)[0];
    const next = /^(?:\s*(?:색|카락|칼))?\s*(?:은|는|이|가|:|색은|색이)\s*(.*)$/.exec(after);
    const late = next ? lastColor(next[1].split(new RegExp(NOUNS, "i"))[0]) : "";
    if (late) return late;
  }
  return "";
}

const SPECIES: [Species, RegExp][] = [
  ["rabbit", /토끼|rabbit|bunny/],
  ["cat", /고양이|냥이|\bcat\b/],
  ["fox", /여우|\bfox\b/],
  ["wolf", /늑대|wolf/],
  ["bear", /곰돌|곰(?=$|[\s,.이은을의])|북극곰|판다|\bbear\b|panda/],
  ["tiger", /호랑이|tiger/],
  ["cow", /젖소|황소|송아지|암소|\bcow\b|\bbull\b/],
  ["pig", /돼지|\bpig\b/],
  ["sheep", /새끼 양|어린양|양떼|산양|염소|sheep|lamb|goat/],
  ["horse", /조랑말|망아지|얼룩말|당나귀|horse|pony/],
  ["deer", /사슴|노루|고라니|deer/],
  ["dog", /강아지|멍멍이|푸들|진돗개|리트리버|\bdog\b|puppy/],
  ["frog", /개구리|두꺼비|frog/],
  ["bird", /병아리|닭|오리|참새|부엉이|올빼미|펭귄|앵무|비둘기|까마귀|독수리|bird|chick|duck|penguin|owl/],
  ["robot", /로봇|robot/],
];
const speciesIn = (t: string, of: readonly Species[]) => SPECIES.find(([k, re]) => of.includes(k) && re.test(t))?.[0] ?? "";

const known = new Map<string, DummyStyle>();

/**
 * `kind`: the body the dummy has. An animal's body takes its kind from all the text; a person's only from the name
 * ("토끼 아저씨"), since a person's text may speak of the animal they own.
 */
export function dummyStyle(name: string, text: string, kind: "biped" | "quad" | "blob", marker: string): DummyStyle {
  const key = JSON.stringify([name, text, kind, marker]);
  const got = known.get(key);
  if (got) return got;
  const t = text.slice(0, 1500);
  const all = `${name} ${t}`;
  const has = (what: string) => worn(t, what).length > 0;
  const old = /할아버지|할머니|노인|노파|영감/.test(all);
  const woman = /할머니|엄마|어머니|여자|여성|소녀|아가씨|누나|언니|이모|고모|아주머니|아줌마|공주|마녀|\bgirl\b|woman/.test(all);
  const species = speciesIn(kind === "biped" ? name : all, kind === "quad" ? QUAD_SPECIES : kind === "blob" ? SMALL_SPECIES : [...QUAD_SPECIES, ...SMALL_SPECIES, "robot"]);

  const hairStyle: HairStyle = /대머리|민머리|\bbald\b/.test(t)
    ? "bald"
    : /양\s?갈래|트윈테일|pigtail/.test(t)
      ? "pigtails"
      : /포니테일|하나로 묶|뒤로 묶|땋|ponytail|braid/.test(t)
        ? "ponytail"
        : /쪽\s?진|올림머리|똥머리|틀어\s?올린|\bbun\b/.test(t)
          ? "bun"
          : /곱슬|파마|뽀글|curly/.test(t)
            ? "curly"
            : /뾰족\S*\s?머리|삐죽|까치집|spiky/.test(t)
              ? "spiky"
              : /긴\s?(?:생)?머리|장발|long hair/.test(t)
                ? "long"
                : /단발|bob cut/.test(t) || woman
                  ? "bob"
                  : "short";
  const beard = /콧수염|moustache|mustache/.test(t) && !/턱수염/.test(t) ? "moustache" : has(BEARD) ? "full" : "";
  const outfit = has(OVERALLS) ? "overalls" : has(DRESS) ? "dress" : has(VEST) ? "vest" : has(JACKET) ? "jacket" : "shirt";
  const overOf = { overalls: OVERALLS, dress: DRESS, vest: VEST, jacket: JACKET, shirt: "" }[outfit];
  const over = overOf ? colorOf(t, overOf) : "";
  // the marker colour stays on the largest piece the text gives no colour for
  const top = colorOf(t, TOP) || (outfit === "dress" ? over || marker : outfit === "shirt" ? marker : over ? marker : "#EDE8DC");
  const skin = /(?:까무잡잡|가무잡잡|구릿빛|갈색 피부|어두운 피부|검은 피부|dark skin|brown skin)/.test(t) ? "#A8714A" : /(?:창백|하얀 피부|흰 피부|pale)/.test(t) ? "#F8E3CC" : "#F2CE92";
  const style: DummyStyle = {
    species,
    fur: colorOf(t, "털|몸통|몸|가죽|깃털|fur|coat|feathers") || (kind !== "biped" && species ? lastColor(t.split(/[,.\n]/)[0]) : ""),
    skin,
    hair: colorOf(t, HEAD) || (old ? "#D9DADC" : "#4A3528"),
    hairStyle,
    beard,
    glasses: has("안경|glasses"),
    hat: !has(HAT) ? "" : /비니|털모자|beanie/.test(t) ? "beanie" : /밀짚|챙\s?넓|벙거지|중절모|등산\s?모자|낚시\s?모자|버킷|straw hat/.test(t) ? "brim" : "cap",
    hatColor: colorOf(t, HAT) || (/밀짚/.test(t) ? "#DDBB6B" : marker),
    outfit,
    top,
    over: over || marker,
    shortSleeves: /반팔|민소매|short sleeve/.test(t) || (/티셔츠/.test(t) && !/긴팔/.test(t)),
    bottom: colorOf(t, BOTTOM) || (outfit === "overalls" ? over || marker : /청바지|jeans/.test(t) ? "#3F5F8F" : ""),
    legs: outfit === "dress" || has("치마|스커트|skirt") ? "skirt" : has("반바지|shorts") ? "short" : "long",
    shoes: colorOf(t, SHOES) || "#4B3A30",
    scarf: has(SCARF) ? colorOf(t, SCARF) || marker : "",
    cape: has(CAPE) ? colorOf(t, CAPE) || marker : "",
    bag: has(BAG) ? colorOf(t, BAG) || "#8A6B45" : "",
  };
  if (known.size > 400) known.clear();
  known.set(key, style);
  return style;
}
