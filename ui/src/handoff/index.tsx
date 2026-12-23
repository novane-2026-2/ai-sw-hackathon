import { type CSSProperties, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import { compose, modelNames, parse, recommend, request, sample, titles, turns } from "./logic";
import { loadSize, saveSize, sizes } from "./textSize";
import { detailedRequest, demoPreviewTurn } from "./usage";
import { TokenPanel } from "./TokenPanel";
import "./handoff.css";

function Pet({ face, width }: { face: string; width?: number }) {
  const still = new URL(`../assets/ghost/pet/${face}.png`, import.meta.url).href;
  const gif = new URL(`../assets/ghost/pet/${face}.gif`, import.meta.url).href;
  return <picture>
    <source media="(prefers-reduced-motion: reduce)" srcSet={still} />
    <img width={width} src={gif} alt="" />
  </picture>;
}

const sites = { ChatGPT: "https://chatgpt.com/", Claude: "https://claude.ai/new" };

// The sandboxed file:// handoff window may lack Clipboard API permission.
// The fallback only copies text selected in this window, never reads clipboard data.
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    if (location.protocol !== "file:") throw Error("Clipboard unavailable");
  }
  const field = document.createElement("textarea");
  const previous = document.activeElement;
  field.readOnly = true;
  field.value = text;
  field.style.cssText = "position:fixed;left:-9999px;top:0";
  document.body.append(field);
  try {
    field.select();
    if (!document.execCommand("copy")) throw Error("Manual copy needed");
  } finally {
    field.remove();
    if (previous instanceof HTMLElement) previous.focus({preventScroll:true});
  }
}

const simpleSteps = ["내 대화 가져오기", "내용 확인하고 다듬기", "새 대화 열어 붙여넣기"];

function Handoff() {
  const [detailed, setDetailed] = useState(false);
  const [longAnswer, setLongAnswer] = useState("");
  const steps = detailed ? ["인수인계 요청하기", "받은 답 확인하기", "새 대화 열어 붙여넣기"] : simpleSteps;
  const [scale, setScale] = useState(loadSize);
  const [step, setStep] = useState(1);
  const [noticeAtEnd, setNoticeAtEnd] = useState(false);
  const requestButton = useRef<HTMLButtonElement>(null);
  const source = useRef<HTMLTextAreaElement>(null);
  const first = useRef<HTMLTextAreaElement>(null);
  const destination = useRef<HTMLHeadingElement>(null);
  const sizeIndex = sizes.indexOf(scale);

  function resize(delta: number) {
    const next = sizes[sizeIndex + delta];
    if (next === undefined) return;
    setScale(next);
    saveSize(next);
  }

  function goTo(n: number) {
    setStep(n);
    const target = [detailed ? requestButton : source, detailed ? source : first, destination][n - 1].current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
  }
  const [count, setCount] = useState(0);
  const [editing, edit] = useState(false);
  const [demo, setDemo] = useState(sample);
  const [real, setReal] = useState<string[] | null>(null);
  const [answer, paste] = useState("");
  const [message, say] = useState("");
  const [fallback, show] = useState("");
  const [busy, lock] = useState(false);
  const playing = !detailed && !real && count > 0 && count < turns.length;
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => setCount(count + 1), 1350);
    return () => clearTimeout(timer);
  }, [count, playing]);

  const values = real ?? demo;
  const [model, reason] = recommend(values[3]);
  const names = modelNames(model);
  const ready = detailed ? !!longAnswer.trim() : real !== null || editing;
  const demoActive = !detailed && !real && count > 0;
  const face = ready ? "thumbs-up" : demoActive ? "reading" : "wave";
  const outgoing = detailed ? longAnswer : compose(values);
  const valid = ready && (detailed || values.every(s => s.trim()));
  function switchMode(next: boolean) {
    if (next === detailed) return;
    setDetailed(next);
    setStep((next ? longAnswer.trim() : real || editing) ? 2 : 1);
    show(""); say(""); setNoticeAtEnd(false);
  }

  async function copy(site?: keyof typeof sites) {
    const text = site ? outgoing : detailed ? detailedRequest : request;
    setNoticeAtEnd(!!site);
    setStep(site ? 3 : 1);
    lock(true);
    show("");
    try {
      await copyText(text);
      say(site ? "복사했어요. 새 대화가 열리지 않으면 직접 열고 붙여 넣어 주세요." : "정리 부탁 글을 복사했어요. 지금 대화 중인 AI에게 직접 보내 주세요.");
    } catch {
      say("복사 권한이 없어요. 아래 글을 선택해 직접 복사해 주세요.");
      show(text);
      return;
    } finally {
      lock(false);
    }
    if (site) window.open(sites[site], "_blank", "noopener,noreferrer");
  }

  const notice = <div role="status" className="notice">
    {message && <><span>{message}</span><button aria-label="알림 닫기" onClick={() => {
      say(""); show("");
      if (noticeAtEnd) destination.current?.focus();
      else source.current?.focus();
    }}>×</button></>}
    {fallback && <textarea readOnly aria-label="직접 복사할 글" value={fallback} onFocus={e => e.target.select()} />}
  </div>;

  return <div className="demo handoff" data-ghost-interactive
    style={{ "--u": scale / 100 + "px" } as CSSProperties}>
    <header>
      <strong><Pet width={42} face="idle" /> GHOST</strong>
      <span className="badge">{demoActive ? "시연용 예시 · 횟수" : "기기 내 편집"}</span>
      <div className="text-size" role="group" aria-label="글씨 크기">
        <button aria-label="글씨 작게" aria-disabled={sizeIndex === 0} onClick={() => resize(-1)}>가-</button>
        <output aria-label="현재 글씨 크기">{scale}%</output>
        <button aria-label="글씨 크게" aria-disabled={sizeIndex === sizes.length - 1} onClick={() => resize(1)}>가+</button>
      </div>
    </header>
    <main>
      <h1>새 대화로 이사</h1>
      <div className="handoff-modes" role="group" aria-label="이사 방법">
        <button disabled={busy} aria-pressed={!detailed} onClick={() => switchMode(false)}>간단히</button>
        <button disabled={busy} aria-pressed={detailed} onClick={() => switchMode(true)}>자세히(긴 작업용)</button>
      </div>
      <ol className="guide" aria-label="이사 순서">
        {steps.map((title, i) => <li key={title}>
          <button aria-current={step === i + 1 ? "step" : undefined}
            disabled={i > 0 && !ready && !detailed} onClick={() => goTo(i + 1)}>
            <b className="step">{i + 1}</b>{title}
            {step === i + 1 && <span className="now">현재</span>}
          </button>
        </li>)}
      </ol>
      <div className="columns">
        <div>
          <section className={step === 1 ? "current" : ""}>
            {detailed ? <>
              <h2><span className="step">1</span>인수인계 요청하기</h2>
              <p>아래 글을 복사해 지금 대화에 보내세요. 받은 답은 새 대화에 그대로 붙여 넣으면 돼요.</p>
              <button ref={requestButton} className="choice" disabled={busy} onClick={() => copy()}>인수인계 부탁 글 복사</button>
              <details><summary>복사할 요청문 보기</summary><p>{detailedRequest}</p></details>
            </> : <>
            <div className="line"><h2><span className="step">1</span>내 대화 가져오기</h2>
              <button className="choice" disabled={busy} onClick={() => copy()}>정리 부탁 글 복사</button></div>
            <p>지금 대화 중인 AI에게 복사한 글을 보내고, 받은 답을 여기에 붙여 넣으세요.</p>
            <textarea ref={source} rows={4} onFocus={() => setStep(1)} aria-label="네 칸 요약 답변" placeholder="목표, 정한 것, 지킬 조건, 남은 일 순서로 네 줄" value={answer}
              onChange={e => {
                const text = e.target.value;
                paste(text); show(""); setNoticeAtEnd(false); setStep(1);
                const result = parse(text);
                if (result && "values" in result) {
                  setReal(result.values); setStep(2); say("네 칸을 채웠어요. 보내기 전에 내용을 확인하세요.");
                } else if (result && "ambiguous" in result) {
                  say("어느 칸에 들어갈 내용인지 확실하지 않아요. 네 줄을 직접 확인해 바로잡아 주세요. 기존 네 칸은 유지돼요.");
                } else say(text.trim() ? "각 줄을 ‘목표: 내용’처럼 입력해 주세요. 기존 네 칸은 유지돼요." : "");
              }} />
            </>}
            {!noticeAtEnd && notice}
            {!detailed && real && <button className="reset" onClick={() => { setStep(1); setReal(null); paste(""); say(""); show(""); }}>내 요약 지우고 예시로 돌아가기</button>}
          </section>
          {detailed && <section className={step === 2 ? "current" : ""}>
            <h2><span className="step">2</span>받은 답 확인하기</h2>
            <p>이 창에서 다시 복사하려면 답을 통째로 붙여 넣으세요. 네 칸으로 나누지 않아요.</p>
            <textarea ref={source} rows={8} aria-label="인수인계 답변 전체" value={longAnswer}
              placeholder="받은 인수인계 글 전체" onFocus={() => setStep(2)}
              onChange={e => { setLongAnswer(e.target.value); setStep(2); say(""); show(""); }} />
          </section>}
          {!detailed && !real && <section>
            <div className="line"><h2>예시 재생 <span className="optional">시연 전용</span></h2><b>횟수 · 대화 {count} / {turns.length}회</b></div>
            <progress aria-label="예시 재생 횟수" max={turns.length} value={count} />
            <small>시연용 {turns.length}회 중 {demoPreviewTurn}회부터 예시를 열 수 있어요. 실제 이사 기준과 무관해요.</small>
            <div className="exchange">
              {count ? <><p><b>나</b> {turns[count-1][0]}</p><p><b>AI</b> {turns[count-1][1].slice(0, 76)}…</p></>
                : <p>발표 PPT 예시로, 5분 발표를 준비하는 동안 이전 대화가 얼마나 쌓이는지 살펴보세요.</p>}
            </div>
            <button className="primary" disabled={playing || busy || !!real} onClick={() => {
              setStep(1); setCount(1); edit(false); setDemo(sample); say(""); show("");
            }}>{playing ? "예시 대화 재생 중…" : "예시 대화 재생"}</button>
            {count >= demoPreviewTurn && !editing && <button className="choice" onClick={() => {
              edit(true); requestAnimationFrame(() => goTo(2));
            }}>예시로 이사 준비</button>}
          </section>}
        </div>
        <div>
          <div className="coach">
            <div className="ghost"><Pet face={face} /></div>
            <section className="bubble" aria-live="polite">
              <b>GHOST</b>
              <div className="hint">{detailed ? "긴 작업은 이유와 진행 상황도 함께 옮겨요." :
                demoActive ? "시연용 발표 예시예요." : real ? "내 대화 요약을 확인해 주세요." : "네 줄로 정리해 이어 가세요."}</div>
              {detailed ? "민감한 내용이 없는지 확인한 뒤 새 대화에 직접 붙여 넣으세요." :
                "목표, 정한 것, 지킬 조건, 남은 일을 확인해요."}
            </section>
          </div>
          {ready && !detailed && <section className={step === 2 ? "current" : ""}>
            <h2><span className="step">2</span>{real ? "내 대화" : "발표 PPT 예시"} 확인하고 다듬기</h2>
            <div className="fields">{titles.map((title, i) => <label key={title}>{title}
              <textarea rows={2} ref={i === 0 ? first : undefined} onFocus={() => setStep(2)} value={values[i]} onChange={e => {
                setStep(2);
                const next = values.slice();
                next[i] = e.target.value;
                if (real) setReal(next); else setDemo(next);
                say(""); show("");
              }} /></label>)}</div>
            <article><b>{model}</b>　{reason}
              <div className="names"><span>ChatGPT · {names.chatgpt}</span><span>Claude · {names.claude}</span></div>
              <small>요금제에 따라 선택할 수 있는 모델이 달라요.</small>
            </article>
            <details onToggle={e => setStep(e.currentTarget.open ? 3 : 2)}><summary>새 대화에 넣을 글 미리보기</summary><p>{compose(values)}</p></details>
          </section>}
          {(ready || detailed) && <section className={step === 3 ? "current" : ""} onFocus={() => setStep(3)}>
            <h3 className="substep" ref={destination} tabIndex={-1}><span className="step">3</span>새 대화 열기</h3>
            <div className="row">{(["ChatGPT","Claude"] as const).map(site =>
              <button key={site} className={site === "ChatGPT" ? "primary" : "choice"}
                disabled={busy || (!detailed && !valid)}
                onClick={() => valid ? copy(site) : window.open(sites[site], "_blank", "noopener,noreferrer")}>
                {valid ? "복사하고 " : ""}{site} 열기</button>)}</div>
            <small>새 대화만 열어요. 붙여넣기와 전송은 직접 해 주세요.</small>
            {noticeAtEnd && notice}
          </section>}
          <TokenPanel text={valid && !demoActive ? outgoing : ""} mode={detailed ? "detailed" : "simple"} />
        </div>
      </div>
    </main>
  </div>;
}

createRoot(document.getElementById("root")!).render(<Handoff />);
