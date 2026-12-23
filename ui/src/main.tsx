import { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import type {
  Snapshot,
  Command,
  Panel,
  GhostBridge,
  Settings,
} from "./contract";
import type { MockBridge } from "./mock";
import { watch, same } from "./bridge";
import "./style.css";

import { sprite, loadFrames } from "./sprite";
const panels = {
  overlay: "코칭",
  dashboard: "대시보드",
  settings: "설정",
  onboarding: "시작 안내",
};
const options = {
  paused: "일시정지",
  autoLocal: "자동 로컬 분석",
  showHints: "자동 말풍선",
  startAtLogin: "로그인 시 시작",
};
const states = [
  "wave",
  "idle",
  "reading",
  "idea",
  "thumbs-up",
  "sparkle",
  "sleep",
  "fade",
] as const;
const metrics = {
  analyzed: "분석",
  applied: "적용",
  copied: "복사",
  kept: "원문 유지",
  undone: "되돌리기",
  independent: "독립 작성",
  retries: "재질문",
  completed: "완료",
  measuredCoachTokens: "코치 토큰 · 실측",
  estimatedCoachTokens: "코치 토큰 · 추정",
};
const integrated = location.hash === "#workspace";
let demo: MockBridge | undefined;
async function init() {
  await loadFrames().catch(() => undefined);
  if (import.meta.env.DEV && !integrated && !window.ghost) {
    demo = new (await import("./mock")).MockBridge();
    window.ghost = demo;
    demo.edit(demo.s.draft!.text);
    demo.emit({ mascot: "wave" });
  }
  createRoot(document.getElementById("root")!).render(
    window.ghost ? (
      <App api={window.ghost} />
    ) : (
      <p role="alert">GHOST 앱과 연결할 수 없어요.</p>
    ),
  );
}
if (location.hash === "#handoff") void loadFrames().catch(() => undefined).then(() => import("./handoff")); else void init();
function App({ api }: { api: GhostBridge }) {
  const [state, set] = useState<Snapshot>(),
    [failed, fail] = useState(false);
  useEffect(() => watch(api, set, () => fail(true)), [api]);
  return state ? (
    <View s={state} api={api} />
  ) : (
    <p>{failed ? "연결 오류" : "연결 중…"}</p>
  );
}
function View({ s, api }: { s: Snapshot; api: GhostBridge }) {
  const { panel, settings, stats, draft: d } = s;
  const a = same(d, s.analysis) ? s.analysis : null;
  const ref = { draftId: d?.draftId ?? "", revision: d?.revision ?? 0 };
  const key = JSON.stringify(ref);
  const [open, expand] = useState(false),
    [mode, show] = useState(""),
    [msg, say] = useState(""),
    [value, input] = useState(""),
    [asleep, sleep] = useState(false);
  const [target, select] = useState(""),
    [preview, confirm] = useState(""),
    [busy, lock] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null),
    composing = useRef(false),
    pending = useRef(false);
  const [chat, write] = useState(d?.text ?? "");
  const small = !integrated && !demo && panel === "overlay";
  useEffect(() => {
    if (d?.source !== "manual" && !composing.current) write(d?.text ?? "");
    confirm("");
    say("");
  }, [key]);
  useEffect(() => {
    sleep(false);
    let t = setTimeout(() => sleep(true), 45000);
    return () => clearTimeout(t);
  }, [s.seq, open, mode]);
  async function send(c: Command) {
    const urgent = c.type === "stopCapture";
    if (!urgent && pending.current) return;
    if (!urgent) {
      pending.current = true;
      lock(true);
    }
    say("");
    try {
      const r = await api.command(c);
      if (!("ok" in r)) {
        say(r.message);
        return;
      }
      if (c.type === "copy") say("복사했어요.");
      if (c.type === "clearHistory") {
        write("");
        input("");
        say("기록을 삭제했어요.");
      }
      if (c.type === "ask" || c.type === "manual" || c.type === "review") {
        show("");
        expand(true);
        input("");
      }
    } catch {
      say("작업에 실패했어요. 연결과 권한을 확인해 주세요.");
    } finally {
      if (!urgent) {
        pending.current = false;
        lock(false);
      }
    }
  }
  function go(panel: Panel) {
    show("");
    expand(false);
    confirm("");
    send({ type: "panel", panel });
    if (panel === "dashboard")
      void api
        .command({ type: "refreshStats" })
        .catch(() => say("통계 갱신 실패"));
  }
  function toggle(k: keyof Settings) {
    send({ type: "settings", settings: { ...settings, [k]: !settings[k] } });
  }
  const invalid = !d?.text.trim() || [...d.text].length > 16000;
  const blocked = busy || s.busy || settings.paused;
  function review(choiceId: string | null = null, remote = false) {
    if (!invalid && !blocked && !composing.current)
      send({ type: "review", ...ref, choiceId, remote });
  }
  const face = settings.paused || asleep ? "sleep" : s.mascot;
  const hint = settings.paused
    ? "코칭을 잠시 멈췄어요."
    : s.busy
      ? "초안을 읽고 있어요…"
      : s.undoId
        ? "입력창에 적용했어요."
        : ((a?.question === "PPT에서 뭘 줄일까?"
            ? "어떤 걸 줄일까요?"
            : a?.question) ??
          (a?.status === "suggest"
            ? "더 분명한 표현이 있어요."
            : a?.status === "pass"
              ? "잘 쓴 초안이에요!"
              : a
                ? "활용 팁이 있어요."
                : "어떤 문장을 도와줄까요?"));
  const capture = s.capture === "active";
  const visible =
    open ||
    mode ||
    s.undoId ||
    ((!!demo || !asleep) &&
      settings.showHints &&
      stats.level < 4 &&
      (stats.level === 1 ||
        a?.status === "clarify" ||
        (stats.level === 2 && a?.status === "suggest")));
  const nav = (
    <nav className="flex flex-wrap gap-1">
      {(Object.keys(panels) as Panel[]).map((p) => (
        <button key={p} aria-pressed={panel === p} onClick={() => go(p)}>
          {panels[p]}
        </button>
      ))}
    </nav>
  );
  const prefs = (Object.keys(options) as (keyof Settings)[]).map((k) => (
    <label key={k}>
      <input type="checkbox" disabled={integrated && k === "startAtLogin"} checked={settings[k]} onChange={() => toggle(k)} />
      {options[k]}
    </label>
  ));
  return (
    <div
      className={small ? "overlay" : demo ? "demo" : "window"}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          show("");
          confirm("");
          expand(false);
        }
      }}
    >
      {!small && (
        <header data-ghost-interactive>
          <strong>
            <img width="40" src={sprite("idle")} alt="" /> GHOST
          </strong>
          {nav}
        </header>
      )}
      <main>
        {integrated && (
          <div className="badge">
            {s.connection === "online" ? "● 로컬 엔진 연결됨" : "로컬 서버 연결 중…"}
          </div>
        )}
        {demo && <div className="badge">●　로컬 데모　/　가상 데이터</div>}
        {capture && (
          <button
            data-ghost-interactive
            className="danger"
            onClick={() => send({ type: "stopCapture" })}
          >
            ● 캡처 중 · 즉시 중지
          </button>
        )}
        {s.capture === "denied" && (
          <p data-ghost-interactive role="alert">
            화면 접근 권한이 거부됐어요.
          </p>
        )}
        {s.connection === "offline" && (
          <p data-ghost-interactive>서버 연결 끊김</p>
        )}
        <div data-ghost-interactive role="status">
          {msg || s.error?.message}
        </div>
        {panel === "dashboard" ? (
          <section data-ghost-interactive>
            <h1>나의 코칭 기록 · Lv. {stats.level}</h1>
            <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {(Object.keys(metrics) as (keyof typeof metrics)[]).map((k) => (
                <div key={k}>
                  <dt>{metrics[k]}</dt>
                  <dd>{stats[k]}</dd>
                </div>
              ))}
            </dl>
            <p>총절감량 · 측정 전</p>
            {d && (
              <div className="row">
                {(["retry", "completed"] as const).map((type, i) => (
                  <button
                    disabled={busy}
                    key={type}
                    onClick={() => send({ type, ...ref })}
                  >
                    {i ? "작업 완료 기록" : "재질문 기록"}
                  </button>
                ))}
              </div>
            )}
          </section>
        ) : panel === "onboarding" || panel === "settings" ? (
          <section data-ghost-interactive>
            <h1>
              {panel === "settings"
                ? "설정"
                : "안녕하세요, 프롬프트 코치 GHOST예요."}
            </h1>
            <p>
              초안을 확인하고 제안을 골라 보세요. Allow는 입력창만 바꿔요.
              {integrated ? "시연용 입력창에서 연습할 수 있어요." : "전송은 직접 해 주세요."}
            </p>
            {prefs}
            <h2>화면 인식</h2>
            <p>
              {integrated ? "이 버전에서는 화면 캡처가 꺼져 있어요." : "선택한 화면의 글을 읽어요. 원격 분석은 매번 별도로 동의해야 해요."}
            </p>
            {!integrated && !capture &&
              (demo ? (
                <>
                  <select
                    aria-label="화면 선택"
                    value={target}
                    onChange={(e) => select(e.target.value)}
                  >
                    <option value="">화면 선택</option>
                    <option>가상 채팅창</option>
                  </select>
                  <button
                    disabled={!target}
                    onClick={() => send({ type: "startCapture" })}
                  >
                    캡처 시작
                  </button>
                </>
              ) : (
                <button onClick={() => send({ type: "startCapture" })}>
                  화면 선택 후 캡처
                </button>
              ))}
            <div className="row">
              <button className="primary" onClick={() => go("overlay")}>
                코칭 시작
              </button>
              {mode === "clear" ? (
                <button
                  className="danger"
                  onClick={() => {
                    send({ type: "clearHistory" });
                    show("");
                  }}
                >
                  기록 삭제 확정
                </button>
              ) : (
                <button onClick={() => show("clear")}>데이터 삭제</button>
              )}
            </div>
          </section>
        ) : (
          <>
            <div className="coach">
              <button
                data-ghost-interactive
                className={"ghost " + face}
                aria-label="GHOST 부르기"
                onClick={() => {
                  sleep(false);
                  expand(true);
                  show("");
                }}
              >
                <img src={sprite(face)} alt="" />
              </button>
              {visible && (
                <section data-ghost-interactive className="bubble">
                  <b style={{ WebkitAppRegion: "drag" } as React.CSSProperties}>
                    GHOST
                  </b>
                  <button
                    className="hint"
                    aria-expanded={open}
                    onClick={() => {
                      if (open) {
                        show("");
                        confirm("");
                      }
                      expand(!open);
                    }}
                  >
                    {hint} {open ? "−" : "＋"}
                  </button>
                  {s.undoId && (
                    <button
                      onClick={() => send({ type: "undo", undoId: s.undoId! })}
                    >
                      되돌리기
                    </button>
                  )}
                  {a?.status === "clarify" && !blocked && (
                    <div className="choices">
                      {a.choices.map((c) => (
                        <button
                          key={c.id}
                          className="choice"
                          onClick={() => review(c.id)}
                        >
                          {c.label}
                        </button>
                      ))}
                    </div>
                  )}
                  {open && (
                    <>
                      {small && nav}
                      <button onClick={() => toggle("paused")}>
                        {settings.paused ? "다시 시작" : "일시정지"}
                      </button>
                      {!settings.paused && (
                        <>
                          {a && !s.busy && (
                            <>
                              {a.rewrite && d && (
                                <>
                                  <p>수정 전</p>
                                  <del>{d.text}</del>
                                  <p>수정 후</p>
                                  <ins>{a.rewrite}</ins>
                                  <div className="row">
                                    <button
                                      className="primary"
                                      disabled={blocked || !d.canApply}
                                      onClick={() =>
                                        send({
                                          type: "apply",
                                          ...ref,
                                          suggestionId: a.suggestionId!,
                                        })
                                      }
                                    >
                                      Allow · 입력창에 적용
                                    </button>
                                    <button
                                      disabled={blocked}
                                      onClick={() =>
                                        send({
                                          type: "copy",
                                          ...ref,
                                          suggestionId: a.suggestionId!,
                                        })
                                      }
                                    >
                                      복사
                                    </button>
                                    {d.canApply ? (
                                      <>
                                        <button
                                          onClick={() => {
                                            expand(false);
                                            box.current?.focus();
                                            say(
                                              "원래 입력창에서 직접 수정하세요.",
                                            );
                                          }}
                                        >
                                          직접 수정
                                        </button>
                                        <button
                                          onClick={() => {
                                            send({ type: "keep", ...ref });
                                            expand(false);
                                          }}
                                        >
                                          원문 유지
                                        </button>
                                      </>
                                    ) : (
                                      <span>복사 전용</span>
                                    )}
                                  </div>
                                </>
                              )}
                              {a.tip && (
                                <details open={a.status === "tip"}>
                                  <summary>
                                    팁 ·{" "}
                                    {a.tip.length > 24
                                      ? a.tip.slice(0, 24) + "…"
                                      : a.tip}
                                    　더 보기
                                  </summary>
                                  {a.tip}
                                </details>
                              )}
                            </>
                          )}
                          <div className="row">
                            <button
                              disabled={blocked || invalid}
                              onClick={() => review()}
                            >
                              {s.error ? "다시 시도" : "로컬 검토"}
                            </button>
                            <button
                              disabled={integrated || blocked || invalid}
                              onClick={() => confirm(preview ? "" : key)}
                            >
                              {integrated ? "원격 검토 꺼짐" : "원격 검토"}
                            </button>
                            {["도움말", "수동 입력"].map((m) => (
                              <button
                                key={m}
                                onClick={() => {
                                  input("");
                                  show(mode === m ? "" : m);
                                }}
                              >
                                {m}
                              </button>
                            ))}
                          </div>
                          {preview === key && d && (
                            <article>
                              이번에 외부로 보낼 초안<p>{d.text}</p>
                              <button
                                disabled={blocked}
                                onClick={() => {
                                  confirm("");
                                  review(null, true);
                                }}
                              >
                                이번 한 번 전송 동의
                              </button>
                              <button onClick={() => confirm("")}>취소</button>
                            </article>
                          )}
                          {mode && (
                            <article>
                              {mode === "도움말" &&
                                [
                                  "모델 선택",
                                  "웹 검색",
                                  "MCP",
                                  "Skills",
                                  "반복 업무",
                                ].map((t) => (
                                  <button
                                    key={t}
                                    onClick={() =>
                                      input(t + "는 언제 쓰면 좋아?")
                                    }
                                  >
                                    {t}
                                  </button>
                                ))}
                              <textarea
                                aria-label={mode}
                                placeholder={
                                  mode === "도움말"
                                    ? "어떤 기능이 궁금하세요?"
                                    : "초안을 붙여 넣으세요"
                                }
                                value={value}
                                onChange={(e) => input(e.target.value)}
                              />
                              <button
                                disabled={
                                  blocked ||
                                  !value.trim() ||
                                  [...value].length > 16000
                                }
                                onClick={() =>
                                  send(
                                    mode === "도움말"
                                      ? {
                                          type: "ask",
                                          text: value,
                                          remote: false,
                                        }
                                      : { type: "manual", text: value },
                                  )
                                }
                              >
                                {mode === "도움말" ? "질문하기" : "로컬로 확인"}
                              </button>
                            </article>
                          )}
                        </>
                      )}
                    </>
                  )}
                </section>
              )}
            </div>
            {demo && (
              <section className="composer">
                <textarea
                  ref={box}
                  aria-label="가상 채팅 입력창"
                  placeholder="초안을 입력해 보세요"
                  value={chat}
                  onCompositionStart={() => {
                    composing.current = true;
                    demo!.edit("", true, false, false);
                  }}
                  onCompositionEnd={(e) => {
                    composing.current = false;
                    demo!.edit(e.currentTarget.value);
                  }}
                  onChange={(e) => {
                    write(e.target.value);
                    if (!composing.current) demo!.edit(e.target.value);
                  }}
                />
                <div className="row">
                  <span>{[...chat].length.toLocaleString()} / 16,000</span>
                  <button
                    onClick={() => {
                      show("도움말");
                      expand(true);
                    }}
                  >
                    도움말
                  </button>
                  <button
                    className="primary"
                    disabled={
                      blocked || !chat.trim() || [...chat].length > 16000
                    }
                    onClick={() => {
                      expand(true);
                      if (d?.source === "manual") {
                        demo!.edit(chat, true, false, false);
                        demo!.analyze(demo!.s.draft!, null);
                      } else if (!a) review();
                    }}
                  >
                    초안 검토 ↗
                  </button>
                </div>
              </section>
            )}
          </>
        )}
        {demo && (
          <details className="tools">
            <summary>데모 도구 · 상태 및 오류 재현</summary>
            <button onClick={() => demo!.edit("이 PPT 좀 줄여줘.")}>
              PPT 예시
            </button>
            <button
              onClick={() =>
                demo!.edit(
                  "대학 신입생에게 보낼 동아리 환영 문자를 존댓말로 두 문장 써줘.",
                )
              }
            >
              좋은 초안
            </button>
            <button onClick={() => demo!.edit("이 PPT 좀 줄여줘.", false)}>
              복사 전용
            </button>
            <button
              onClick={() =>
                demo!.emit({
                  connection: s.connection === "demo" ? "offline" : "demo",
                })
              }
            >
              {s.connection === "demo" ? "서버 종료" : "서버 복구"}
            </button>
            <button
              onClick={() => {
                demo!.deny = !demo!.deny;
                demo!.emit({ capture: demo!.deny ? "denied" : "off" });
              }}
            >
              권한 거부 {demo.deny ? "해제" : ""}
            </button>
            <button
              onClick={() => {
                demo!.slow = !demo!.slow;
                demo!.edit(chat);
              }}
            >
              응답 지연 {demo.slow ? "해제" : "3초"}
            </button>
            {states.map((mascot) => (
              <button key={mascot} onClick={() => demo!.emit({ mascot })}>
                {mascot}
              </button>
            ))}
          </details>
        )}
        {integrated && (
          <section className="composer" hidden={panel !== "overlay"}>
            <label htmlFor="ghost-editor">시연용 입력창 · 전송 기능 없음</label>
            <textarea id="ghost-editor" ref={box} spellCheck={false}
              placeholder="초안을 입력해 보세요" />
          </section>
        )}
      </main>
    </div>
  );
}
