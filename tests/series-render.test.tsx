import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { writeFileSync } from "node:fs";
import type { ReactNode } from "react";
import { PlanProvider, type PlanCtx } from "@/app/projects/[id]/series/shared";
import { CharactersStage, IdeaStage, LoglineStage, PlanStage, StyleStage, WorldStage, type SeriesDoc } from "@/app/projects/[id]/series/stages";
import { ProjectList } from "@/app/projects/project-list";
import { STAGES, approveStage, createSeries, editStage, episodeNumber, nextEpisode, type SeriesData } from "@/lib/series/model";
import { applySeriesJob } from "@/lib/series/jobs";
import type { Jobs } from "@/app/projects/[id]/use-jobs";
import { EpisodeEditor } from "@/app/projects/[id]/series/episode-editor";
import { SeriesEditor } from "@/app/projects/[id]/series/series-editor";
import { AssetsPanel } from "@/app/projects/[id]/series/assets-panel";
import { approveEpStage, createEpisode, seriesBasis } from "@/lib/series/model";
import { applyEpisodeJob } from "@/lib/series/jobs";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));

let shot = 0;
/** Render a stage with an in-memory document (no Supabase). */
function render(data: SeriesData, node: (doc: SeriesDoc) => ReactNode, canEdit = true, extra: Partial<PlanCtx> = {}): string {
  const doc = { data, version: 3, status: "saved", edit: () => {}, flush: async () => true, commit: async () => 4 } as unknown as SeriesDoc;
  const jobs = { jobs: [], requestPlan: async () => null, markApplied: async () => {}, requestError: null } as unknown as Jobs;
  const ctx: PlanCtx = { projectId: "p", workspaceId: "w", canEdit, jobs, ask: async () => null, assets: new Map(), addAsset: () => {}, flush: async () => true, ...extra };
  const html = renderToStaticMarkup(<PlanProvider value={ctx}>{node(doc)}</PlanProvider>);
  if (process.env.UI_OUT) writeFileSync(`${process.env.UI_OUT}/${expect.getState().currentTestName?.replace(/[^a-z0-9가-힣]+/gi, "_").slice(-40)}_${shot++}.html`, html);
  return html;
}

function work(): SeriesData {
  let d = createSeries("하나와 몰리", "series", { episodeCount: 2, episodeSeconds: 420 });
  d = applySeriesJob(d, "sx_ideas", { ideas: [{ title: "캠핑 소동", pitch: "겁 많은 아빠가 숲에서 길을 잃은 딸을 찾는다.", hook: "애벌레에 비명을 지르는 아빠", target: "4~7세와 부모", tags: ["가족", "모험"] }, { title: "유리섬의 비밀", pitch: "유리 공방의 양말 요정.", hook: "깨진 유리가 노래한다", target: "프리스쿨", tags: ["판타지"] }] });
  d = editStage(d, "idea", (x) => ({ ...x, ideaId: x.ideas[0].id, source: { projectId: "src", fileName: "20화_캠핑소동.pdf", chars: 17635 } }));
  d = applySeriesJob(d, "sx_loglines", { loglines: [{ text: "겁 많은 아빠가 딸을 구하러 폭우 치는 숲에 들어간다.", protagonist: "아빠", goal: "딸을 찾는다", obstacle: "벌레와 뱀", stakes: "딸의 믿음" }] });
  d = editStage(d, "logline", (x) => ({ ...x, loglineId: x.loglines[0].id }));
  d = applySeriesJob(d, "sx_world", { world: { summary: "유리 공예의 섬", era: "현대", place: "무라노 섬", language: "한국어", life: "", look: "파스텔 집", rules: ["몰리는 양말이다"], taboos: ["욕설", "휴대폰 통화"], tone: "포근함" } });
  d = applySeriesJob(d, "sx_plan", { synopsis: "캠핑을 간 가족이 숲에서 소동을 겪는다." });
  return applySeriesJob(d, "sx_characters", { characters: [{ name: "하나", role: "lead", intro: "여섯 살", personality: "씩씩함", want: "모험", appearance: "단발머리", costume: "노란 우비", voice: "또랑또랑" }] });
}
const go = () => {};

describe("series stage screens", () => {
  it("idea: settings, the scenario card, idea cards with the adopted one", () => {
    const html = render(work(), (doc) => <IdeaStage doc={doc} go={go} />);
    expect(html).toContain("1. 아이디어");
    expect(html).toContain("OTT·TV 시리즈 (가로 16:9)");
    expect(html).toContain("회차 수와 회차당 길이는 화면 위 ‘분량’에서 언제든 바꿉니다.");
    expect(html).toContain("20화_캠핑소동.pdf");
    expect(html).toContain("원고를 읽어 기획 채우기");
    expect(html).toContain("아이디어 3개 만들기");
    expect(html.match(/채택됨/g)).toHaveLength(1);
    expect(html).toContain("이 아이디어 채택");
    expect(html).toContain("승인하고 다음: 로그라인 →");
    const blank = render(createSeries("새", "shorts"), (doc) => <IdeaStage doc={doc} go={go} />);
    expect(blank).toContain("파일 올리기 (PDF · DOCX · TXT)");
    expect(blank).toContain("아이디어를 하나 채택하세요.");
    expect(blank).toContain("위 항목을 채우면 승인할 수 있습니다.");
  });

  it("logline, world, plan and characters show their drafts and what keeps them from approval", () => {
    const d = work();
    const logline = render(d, (doc) => <LoglineStage doc={doc} go={go} />);
    expect(logline).toContain("채택한 아이디어 · 캠핑 소동");
    expect(logline).toContain("/120자");
    expect(logline).toContain("먼저 앞 단계를 승인하세요: 아이디어.");
    const world = render(d, (doc) => <WorldStage doc={doc} go={go} />);
    expect(world).toContain("세계관·배경 다시 만들기");
    expect(world).toContain("몰리는 양말이다");
    expect(world).toContain("지우기: 휴대폰 통화");
    const plan = render(d, (doc) => <PlanStage doc={doc} go={go} />);
    expect(plan).toContain("4. 시놉시스");
    expect(plan).toContain("시놉시스 다시 만들기");
    expect(plan).toContain("숫자(회차 수 × 회차당 길이)로만");
    expect(plan).not.toContain("화 제목");
    const cast = render(d, (doc) => <CharactersStage doc={doc} go={go} />);
    expect(cast).toContain("캐릭터·의상·변신 다시 만들기");
    expect(cast).toContain("이야기에서 의상·변신 찾기");
    // the list: a card per character — without a picture, the written design
    expect(cast).toContain('aria-label="하나 열기"');
    expect(cast).toContain("그림 없음");
    expect(cast).toContain("단발머리");
    expect(cast).toContain("의상: 노란 우비");
    expect(cast).not.toContain("← 캐릭터 목록");
    // a card opens the character in tabs, one tab at a time
    const opened = render(d, (doc) => <CharactersStage doc={doc} go={go} tab="profile" />);
    expect(opened).toContain("← 캐릭터 목록");
    expect(opened).toContain("의상·변신(선택)");
    expect(opened).toContain("한 줄 소개 (나이·직업)");
    expect(opened).not.toContain("기본 의상");
    const listed = render(applySeriesJob(d, "sx_looks", { looks: [{ character: "하나", kind: "form", name: "나비", description: "", where: "" }] }), (doc) => <CharactersStage doc={doc} go={go} />);
    expect(listed).toContain("변신 1");
    expect(listed).toContain("시트 없는 모습 1");
    const looks = applySeriesJob(d, "sx_looks", { looks: [{ character: "하나", kind: "outfit", name: "캠핑", description: "노란 야구모자", where: "S#2" }, { character: "하나", kind: "form", name: "나비", description: "", where: "" }] });
    const tabbed = render(looks, (doc) => <CharactersStage doc={doc} go={go} tab="looks" />);
    expect(tabbed).toContain("시트가 아직 없는 모습 2개: 하나 · 캠핑, 하나 · 나비");
    expect(tabbed).toContain("의상·변신(선택) 2");
    expect(tabbed).toContain("나오는 곳: S#2");
    expect(tabbed).toContain("시트 그리기");
    expect(cast).toContain("+ 인물 더하기");
    expect(cast).toContain("승인하고 다음: 회차 작업 →");
  });

  it("visual: reference pictures and picture generation on the world, style and character stages", () => {
    let d = work();
    const pic = (id: string) => [id, { id, kind: "design_ref", name: `${id}.png`, mime: "image/png", sizeBytes: 1, width: 10, height: 10, projectId: "p", createdAt: "", url: `https://x/${id}.png`, previewUrl: `https://x/${id}_p.jpg` }] as const;
    const assets = new Map([pic("w1"), pic("r1"), pic("s1"), pic("s2"), pic("c1"), pic("p1"), pic("p2")]) as PlanCtx["assets"];
    const empty = render(d, (doc) => <StyleStage doc={doc} go={go} />);
    expect(empty).toContain("5. 스타일");
    expect(empty).toContain("화풍 제안 받기");
    expect(empty).toContain("먼저 화풍 설명이나 스타일 프롬프트를 채우세요.");
    expect(empty).toContain("화풍 참고 그림 <span");
    expect(empty).toContain("0/6장");
    expect(render(d, (doc) => <WorldStage doc={doc} go={go} />)).toContain("참고 그림을 먼저 올리세요.");

    d = { ...d, world: { ...d.world, refAssetIds: ["w1"] }, style: { ...d.style, description: "굵은 선", prompt: "bold outlines", refAssetIds: ["r1"], sampleAssetId: "s1", candidates: ["s2", "s1"] } };
    const hana = d.characters[0].id;
    d = { ...d, characters: d.characters.map((c) => (c.id === hana ? { ...c, refAssetIds: ["c1"], imageAssetId: "p1", images: ["p2", "p1"] } : c)) };
    const world = render(d, (doc) => <WorldStage doc={doc} go={go} />, true, { assets });
    expect(world).toContain("https://x/w1_p.jpg");
    expect(world).toContain("참고 그림을 읽어 ‘모습’ 채우기");
    const style = render(d, (doc) => <StyleStage doc={doc} go={go} />, true, { assets });
    expect(style).toContain("참고 그림으로 화풍 다시 정리");
    expect(style).toContain("스타일 샘플 더 그리기");
    expect(style).toContain("Nano Banana 2.1 · 1K");
    expect(style.match(/채택됨/g)).toHaveLength(1);
    expect(style.match(/이 샘플 채택/g)).toHaveLength(1);
    expect(style).toContain("샘플로 채택");
    expect(style).toContain("승인하고 다음: 캐릭터 →");
    const cast = render(d, (doc) => <CharactersStage doc={doc} go={go} tab="design" />, true, { assets });
    expect(cast).toContain("6. 캐릭터");
    expect(cast).toContain("하나의 기준 그림");
    expect(cast).toContain("기준 그림 후보 더 그리기");
    expect(cast).toContain("캐릭터 시트 그리기");
    expect(cast).toContain("참고 그림을 읽어 외형·의상 채우기");
    // the uploaded reference and the other candidate can each become the 기준 그림
    expect(cast.match(/>기준 그림으로</g)).toHaveLength(2);
    // a reviewer sees the pictures, and no buttons that change them
    const reviewer = render(d, (doc) => <CharactersStage doc={doc} go={go} tab="design" />, false, { assets });
    expect(reviewer).toContain("https://x/p1_p.jpg");
    expect(reviewer).not.toContain(">기준 그림으로<");
    expect(reviewer).not.toContain("+ 그림 올리기");
  });

  it("assets: a tab per kind, cards, and an item's own page; a character's voice with its sample", () => {
    let d = applySeriesJob(work(), "sx_assets", { items: [{ kind: "location", name: "숲속 캠핑장", description: "전나무 공터", character: "" }, { kind: "costume", name: "노란 잠옷", description: "별무늬", character: "하나" }] });
    const blank = render(work(), (doc) => <AssetsPanel doc={doc} />);
    expect(blank).toContain("시놉시스에서 애셋 뽑기");
    expect(blank).toContain("스타일 단계에서 화풍을 먼저 정해야 애셋 그림을 그릴 수 있습니다.");
    expect(blank).toContain("+ 장소 더하기");
    expect(render(work(), (doc) => <AssetsPanel doc={doc} tab="art" />)).toContain("+ 미술 더하기");
    const pic = (id: string, mime = "image/png") => [id, { id, kind: "sheet", name: id, mime, sizeBytes: 1, width: 10, height: 10, projectId: "p", createdAt: "", url: `https://x/${id}.bin`, previewUrl: `https://x/${id}_p.jpg` }] as const;
    const assets = new Map([pic("a1"), pic("a2"), pic("au1", "audio/mpeg")]) as PlanCtx["assets"];
    d = { ...d, style: { ...d.style, description: "굵은 선" }, episodes: [{ id: "e1", title: "", summary: "", hook: "", projectId: "ep-1" }], assets: d.assets.map((a) => (a.kind === "location" ? { ...a, imageAssetId: "a1", images: ["a2", "a1"] } : a)) };
    // the list: one tab per kind with its count, a card per item (its picture, or an empty box to draw or upload into)
    const list = render(d, (doc) => <AssetsPanel doc={doc} />, true, { assets });
    expect(list).toContain("대본에서 애셋 더 뽑기");
    for (const t of ["장소 1<", "소품 0<", "의상 1<", "미술 0<"]) expect(list).toContain(t);
    expect(list).toContain("https://x/a1_p.jpg");
    expect(list).toContain(">AI<");
    expect(list).toContain("다른 그림 1장");
    expect(list).not.toContain("노란 잠옷");
    const costumes = render(d, (doc) => <AssetsPanel doc={doc} tab="costume" />, true, { assets });
    for (const t of ["노란 잠옷", "비어 있음", "AI로 만들기", "내 이미지 올리기", "또는 이미지를 끌어 놓기"]) expect(costumes).toContain(t);
    expect(render(d, (doc) => <AssetsPanel doc={doc} tab="costume" />, false, { assets })).not.toContain("내 이미지 올리기");
    // a card opens the item's own page
    const html = render(d, (doc) => <AssetsPanel doc={doc} open={d.assets[0].id} />, true, { assets });
    expect(html).toContain("← 애셋 목록");
    expect(html).toContain("그림 후보 더 그리기");
    expect(html.match(/사용 중/g)).toHaveLength(1);
    expect(html.match(/>이 그림을 쓰기</g)).toHaveLength(1);
    const costume = render(d, (doc) => <AssetsPanel doc={doc} open={d.assets[1].id} />, true, { assets });
    expect(costume).toContain("입는 인물");
    expect(costume).toContain("하나의 기준 그림이 아직 없습니다.");

    const hana = d.characters[0].id;
    const unpicked = render(d, (doc) => <CharactersStage doc={doc} go={go} tab="voice" />, true, { assets });
    expect(unpicked).toContain("목소리 고르기");
    expect(unpicked).toContain("먼저 목소리를 고르세요.");
    d = { ...d, characters: d.characters.map((c) => (c.id === hana ? { ...c, voiceId: "v2", voiceType: "preset", voiceName: "Brielle", voiceSampleAssetId: "au1", voiceSampleOf: "v1" } : c)) };
    const voiced = render(d, (doc) => <CharactersStage doc={doc} go={go} tab="voice" />, true, { assets });
    expect(voiced).toContain("고른 목소리: <b>Brielle</b>");
    expect(voiced).toContain("목소리 샘플 다시 만들기");
    expect(voiced).toContain('src="https://x/au1.bin"');
    expect(voiced).toContain("이전에 고른 목소리의 샘플");
  });

  it("an approved stage offers the next one; one approved before an earlier change asks for another look; reviewers only read", () => {
    let d = STAGES.reduce((x, s) => approveStage(x, s), work());
    const ok = render(d, (doc) => <WorldStage doc={doc} go={go} />);
    expect(ok).toContain("승인 취소");
    expect(ok).toContain("다음: 시놉시스 →");
    d = editStage(d, "logline", (x) => ({ ...x, loglines: x.loglines.map((l) => ({ ...l, goal: "딸과 몰리를 찾는다" })) }));
    const again = render(d, (doc) => <WorldStage doc={doc} go={go} />);
    expect(again).toContain("다시 확인 필요");
    expect(again).toContain("이 단계를 승인한 뒤에 앞 단계의 내용이 바뀌었습니다.");
    const reviewer = render(work(), (doc) => <IdeaStage doc={doc} go={go} />, false);
    expect(reviewer).not.toContain("이 아이디어 채택");
    expect(reviewer).not.toContain("직접 쓰기");
  });
});

describe("series and episode editors", () => {
  const base = { projectId: "p", workspaceId: "w", userId: "u", canEdit: true, recovered: false, initialVersion: 2, initialJobs: [], members: [] as [string, string][] };
  const out = (name: string, html: string) => {
    if (process.env.UI_OUT) writeFileSync(`${process.env.UI_OUT}/${name}.html`, html);
    return html;
  };

  it("the series editor lists the stages with their status and opens on the first one not approved", () => {
    const d = approveStage(work(), "idea");
    const html = out("series", renderToStaticMarkup(<SeriesEditor {...base} initialData={d} episodeRows={[]} />));
    expect(html).toContain("← 작품 목록");
    expect(html).toContain("OTT·TV 시리즈 (가로 16:9) · 2화 × 7분");
    expect(html).toContain("7. 씬 구성");
    expect(html).toContain("13. 편집·내보내기");
    expect(html).toContain('aria-label="회차 수"');
    expect(html).toContain("= 약 14분");
    expect(html).toContain("2. 로그라인");
    expect(html).toContain("로그라인 3개 만들기");
    const done = STAGES.reduce((x, s) => approveStage(x, s), work());
    const eps = renderToStaticMarkup(<SeriesEditor {...base} initialData={{ ...done, episodes: [{ id: "a", title: "", summary: "", hook: "", projectId: "ep1" }] }} episodeRows={[{ projectId: "ep1", currentStep: 1, approvedThrough: 0, updatedAt: "" }]} />);
    expect(eps).toContain("회차 작업 — 씬 구성·대본");
    expect(eps).toContain("대본 작업 중");
    expect(eps).toContain("시작하기");
  });

  it("an episode that is its own document shows one line of stages, its number, and the other episodes", () => {
    const one = nextEpisode(work(), "root", 2, true);
    expect(one.characters.map((c) => c.name)).toEqual(work().characters.map((c) => c.name));
    expect(one.synopsis).toBe("");
    expect(episodeNumber(one)).toBe(2);
    expect(nextEpisode(work(), "root", 3, false).characters).toEqual([]);
    const rows = [{ seriesId: "root", number: 1, name: "하나와 몰리 1화" }, { seriesId: "p", number: 2, name: "하나와 몰리 2화" }];
    const html = out("single", renderToStaticMarkup(<SeriesEditor {...base} initialData={one} episodeRows={[]} work={rows} />));
    expect(html).toContain("하나와 몰리 · 2화");
    expect(html).toContain('href="/projects/root"');
    expect(html).toContain("+ 회차");
    expect(html).toContain("이 회차의 길이");
    expect(html).not.toContain('aria-label="회차 수"');
    expect(html).toContain("1. ");
    expect(html).toContain("13. 편집·내보내기");
    const linked = renderToStaticMarkup(<SeriesEditor {...base} initialData={{ ...one, episodes: [{ id: "a", title: "", summary: "", hook: "", projectId: "ep9" }] }} episodeRows={[]} work={rows} />);
    expect(linked).toContain('href="/projects/ep9?view=edit"');
    // 대본 → 애셋 → 쇼트 분할: the assets stand between, with their own state and a way on
    const at = { ...one, assets: [{ id: "a1", kind: "prop" as const, name: "손전등", description: "", characterId: "", refAssetIds: [], imageAssetId: "x", images: [] }, { id: "a2", kind: "art" as const, name: "풍선", description: "", characterId: "", refAssetIds: [], imageAssetId: "", images: [] }], episodes: [{ id: "a", title: "", summary: "", hook: "", projectId: "ep9" }] };
    const stages = { scenes: "approved", script: "approved", shots: "empty", acting: "empty", video: "empty", edit: "empty" } as const;
    const onAssets = renderToStaticMarkup(<SeriesEditor {...base} initialData={at} episodeRows={[{ projectId: "ep9", currentStep: 2, approvedThrough: 1, updatedAt: "", stages }]} work={rows} initialView="assets" />);
    expect(onAssets).toContain("그림 1/2");
    expect(onAssets).toMatch(/다음: (<!-- -->)?쇼트 분할/);
    expect(onAssets).toContain("그림이 없는 애셋이 1개 있습니다.");
    expect(onAssets).toContain('10. 쇼트 분할</span><span class="pill ">시작 전');
    const onScript = renderToStaticMarkup(<EpisodeEditor {...base} initialData={createEpisode("p", 2, "")} seriesId="p" series={at} number={2} work={rows} initialView="script" />);
    expect(onScript).toContain("승인하고 다음: 애셋 →");
    expect(onScript).toContain("그림 1/2");
    const ep = renderToStaticMarkup(<EpisodeEditor {...base} initialData={createEpisode("p", 2, "하나와 몰리 2화")} seriesId="p" series={one} number={2} work={rows} initialView="script" />);
    expect(ep).toContain('href="/projects/p?view=world"');
    expect(ep).toContain('href="/projects/root"');
    expect(ep).toContain('aria-current="step"');
  });

  it("the list of works shows one row per work with its episodes", () => {
    const row = (id: string, name: string, workId: string, number: number) => ({ id, name, status: "active" as const, current_version: 1, current_step: 0, approved_through: -1, thumbnail_asset_id: null, updated_at: "2026-12-19T00:00:00Z", thumbUrl: null, docKind: "series" as const, workId, number });
    const html = out("list", renderToStaticMarkup(<ProjectList projects={[row("b", "하나와 몰리 2화", "a", 2), row("a", "하나와 몰리", "a", 1), row("c", "다른 작품", "c", 1)]} workspaceId="w" canEdit />));
    expect(html.split("하나와 몰리").length).toBeGreaterThan(1);
    expect(html).toContain('href="/projects/a"');
    expect(html).toContain('href="/projects/b"');
    expect(html).toContain("2화");
    expect(html).toContain("다른 작품");
  });

  it("the episode editor shows the episode's plan, scene cards, and the script with its estimated length", () => {
    const series = STAGES.reduce((x, s) => approveStage(x, s), work());
    const mark = seriesBasis(series);
    let ep = applyEpisodeJob(createEpisode("s", 1, "캠핑 소동"), "ep_scenes", { scenes: [{ intExt: "EXT", place: "캠핑장", time: "낮", summary: "텐트를 친다.", seconds: 200 }, { intExt: "EXT", place: "숲", time: "해질녘", summary: "길을 잃는다.", seconds: 220 }] });
    const cards = out("episode-scenes", renderToStaticMarkup(<EpisodeEditor {...base} initialData={ep} seriesId="s" series={series} number={1} />));
    expect(cards).toContain("하나와 몰리 · 1화");
    expect(cards).toContain("이 회차의 내용 (선택)");
    expect(cards).toContain("원고를 2화로 나눴을 때");
    expect(cards).toContain("씬 구성 다시 만들기");
    expect(cards).toContain("7분</strong> / 회차 길이 7분");
    expect(cards).toContain("승인하고 다음: 대본 →");
    ep = approveEpStage(ep, "scenes", mark);
    ep = applyEpisodeJob(ep, "ep_script", { scenes: [{ scene: 1, blocks: [{ kind: "action", character: "", paren: "", text: "아빠가 망치질을 한다." }, { kind: "dialogue", character: "하나", paren: "신나서", text: "아빠, 벌레!" }, { kind: "dialogue", character: "할아버지", paren: "", text: "허허." }] }] });
    const script = out("episode-script", renderToStaticMarkup(<EpisodeEditor {...base} initialData={ep} seriesId="s" series={series} number={1} />));
    expect(script).toContain("S#01 EXT. 캠핑장 - 낮");
    expect(script).toContain("대본 옮기기 · 빈 씬 1개");
    expect(script).toContain("대본 쓰기 · 빈 씬 1개");
    expect(script).toContain("첨부한 원고 내려받기 (TXT)");
    expect(script).toContain("이 씬 옮기기");
    expect(script).toContain("이 씬 쓰기");
    expect(script).toContain("대본 내려받기 (TXT)");
    expect(script).toContain("이 씬 다시 쓰기");
    expect(script).toContain("캐릭터에 없는 이름이 대사를 합니다: 할아버지");
  });
});

describe("쇼트 분할 screen", () => {
  it("lists a scene's shots with their settings, the 콘티 as an option, and what the script still lacks", async () => {
    const { ShotsStage } = await import("@/app/projects/[id]/series/shots-stage");
    const series = work();
    let ep = createEpisode("s", 1, "");
    ep = applyEpisodeJob(ep, "ep_scenes", { scenes: [{ intExt: "EXT", place: "숲", time: "밤", summary: "길을 잃는다", seconds: 30 }] });
    ep = applyEpisodeJob(ep, "ep_script", { scenes: [{ scene: 1, blocks: [{ kind: "action", character: "", paren: "", text: "하나가 걷는다." }, { kind: "dialogue", character: "하나", paren: "", text: "누구 없어요?" }] }] });
    const empty = render(series, () => <ShotsStage doc={{ data: ep, edit: () => {} } as never} series={series} chain={false} setChain={() => {}} />);
    expect(empty).toContain("쇼트가 없는 씬 1개 나누기");
    expect(empty).toContain("이 씬 나누기");
    ep = applyEpisodeJob(ep, "ep_shots", { cast: [], scenes: [{ scene: 1, set: [], staging: [{ name: "하나", x: 0, z: 0, rot: 0, pose: "walk" }], shots: [{ size: "FS", angle: "eye", move: "tracking", lens: 35, seconds: 4, description: "하나가 숲길을 걷는다.", characters: ["하나"], assets: [], blocks: [2], bearing: 20, moved: [] }] }] }, {}, series);
    const html = render(series, () => <ShotsStage doc={{ data: ep, edit: () => {} } as never} series={series} chain={false} setChain={() => {}} />);
    expect(html).toContain("S#01-C01");
    expect(html).toContain("콘티 보기 (선택)");
    expect(html).toContain("하나가 숲길을 걷는다.");
    expect(html).toContain("<strong>하나</strong>: 누구 없어요?");
    expect(html).toContain("어느 쇼트에도 들어가지 않은 대본 블록이 1개 있습니다.");
    expect(html).toContain("모든 씬에 쇼트가 있습니다");
  });
});
