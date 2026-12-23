import { type CSSProperties, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import { compose, estimate, modelNames, history, parse, recommend, request, sample, titles, turns } from "./logic";
import { loadSize, saveSize, sizes } from "./textSize";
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
const fmt = (n: number) => n.toLocaleString("ko-KR");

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

const steps = ["내 대화 가져오기", "내용 확인하고 다듬기", "새 대화 열어 붙여넣기"];

function Handoff() {
  const [scale, setScale] = useState(loadSize);
  const [step, setStep] = useState(1);
  const [noticeAtEnd, setNoticeAtEnd] = useState(false);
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
    const target = [source, first, destination][n - 1].current;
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
  const playing = count > 0 && count < turns.length;
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => setCount(count + 1), 1350);
    return () => clearTimeout(timer);
  }, [count, playing]);

  const values = real ?? demo;
  const { previous, keep, move, rounds, suggest, percent } = estimate(count, demo);
  const [model, reason] = recommend(values[3]);
  const names = modelNames(model);
  const ready = real !== null || editing;
  const face = real ? "thumbs-up" : suggest ? "idea" : count ? "reading" : "wave";

  async function copy(site?: keyof typeof sites) {
    const text = site ? compose(values) : request;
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
      <span className="badge">{real ? "내 대화 · 기기 내 편집" : "시연용 예시 · 추정값"}</span>
      <div className="text-size" role="group" aria-label="글씨 크기">
        <button aria-label="글씨 작게" aria-disabled={sizeIndex === 0} onClick={() => resize(-1)}>가-</button>
        <output aria-label="현재 글씨 크기">{scale}%</output>
        <button aria-label="글씨 크게" aria-disabled={sizeIndex === sizes.length - 1} onClick={() => resize(1)}>가+</button>
      </div>
    </header>
    <main>
      <h1>새 대화로 이사</h1>
      <ol className="guide" aria-label="이사 순서">
        {steps.map((title, i) => <li key={title}>
          <button aria-current={step === i + 1 ? "step" : undefined}
            disabled={i > 0 && !ready} onClick={() => goTo(i + 1)}>
            <b className="step">{i + 1}</b>{title}
            {step === i + 1 && <span className="now">현재</span>}
          </button>
        </li>)}
      </ol>
      <div className="columns">
        <div>
          <section className={step === 1 ? "current" : ""}>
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
            {!noticeAtEnd && notice}
            {real && <button className="reset" onClick={() => { setStep(1); setReal(null); paste(""); say(""); show(""); }}>내 요약 지우고 예시로 돌아가기</button>}
          </section>
          {!real && <section>
            <div className="line"><h2>예시로 먼저 보기 <span className="optional">선택</span></h2><b>대화 {count} / {turns.length}회</b></div>
            <div className="line meter"><span>이번에 다시 읽는 토큰(추정)</span><b>{fmt(previous)}</b></div>
            <div className="chart" aria-hidden="true">
              {history.map((n, i) => <div key={i}><i style={{height: i < count ? n / history[history.length - 1] * 100 + "%" : 0}} /></div>)}
            </div>
            <small>답변은 앞부분만 보여요. 계산에는 전체를 써요.</small>
            <div className="exchange">
              {count ? <><p><b>나</b> {turns[count-1][0]}</p><p><b>AI</b> {turns[count-1][1].slice(0, 76)}…</p></>
                : <p>발표 PPT 예시로, 5분 발표를 준비하는 동안 이전 대화가 얼마나 쌓이는지 살펴보세요.</p>}
            </div>
            <button className="primary" disabled={playing || busy || !!real} onClick={() => {
              setStep(1); setCount(1); edit(false); setDemo(sample); say(""); show("");
            }}>{playing ? "예시 대화 재생 중…" : "예시 대화 재생"}</button>
          </section>}
        </div>
        <div>
          <div className="coach">
            <div className="ghost"><Pet face={face} /></div>
            <section className="bubble" aria-live="polite">
              <b>GHOST</b>
              <div className="hint">{real ? "내 대화 요약을 확인해 주세요." : suggest ?
                "대화가 길어졌어요. 정리해서 새 대화로 옮길까요?" :
                count ? "지금은 이 대화에서 계속해도 좋아요." : "앞 대화도 매번 다시 읽어요."}</div>
              {real ? "실제 대화 길이를 몰라 비용은 비교하지 않아요." : suggest ?
                "이전 대화를 반복해서 읽는 것보다 요약해서 옮기는 편이 더 적게 들어요." :
                "8회 이상 대화하고 옮길 때 30% 이상 줄어들면 알려 드릴게요."}
            </section>
          </div>
          {!real && <section>
            <div className="line">
              <h2>앞으로 {rounds}번 더 대화할 때 · 예상 토큰</h2>
              {percent > 0 && <b className="saving">이 예시에서 약 {percent}% 적어요(추정)</b>}
            </div>
            <dl><div className={count && keep < move ? "best" : ""}><dt>계속하기</dt><dd>{fmt(keep)}</dd></div>
              <div className={suggest ? "best" : ""}><dt>옮기기</dt><dd>{fmt(move)}</dd></div></dl>
            <small>옮기기는 기존 대화 읽기와 요약 생성까지 포함해요. 공통 질문과 답변은 제외했어요.</small>
            {!editing && <button className="primary" disabled={!suggest} onClick={() => { edit(true); requestAnimationFrame(() => goTo(2)); }}>이사 준비</button>}
          </section>}
          {ready && <section className={step === 2 ? "current" : ""}>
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
          {ready && <section className={step === 3 ? "current" : ""} onFocus={() => setStep(3)}>
            <h3 className="substep" ref={destination} tabIndex={-1}><span className="step">3</span>새 대화 열기</h3>
            <div className="row">{(["ChatGPT","Claude"] as const).map(site =>
              <button key={site} className={site === "ChatGPT" ? "primary" : "choice"}
                disabled={busy || values.some(s => !s.trim())} onClick={() => copy(site)}>복사하고 {site} 열기</button>)}</div>
            <small>새 대화만 열어요. 붙여넣기와 전송은 직접 해 주세요.</small>
            {noticeAtEnd && notice}
          </section>}
        </div>
      </div>
    </main>
  </div>;
}

createRoot(document.getElementById("root")!).render(<Handoff />);