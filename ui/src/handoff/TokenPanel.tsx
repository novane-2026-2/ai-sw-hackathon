import { useState } from "react";
import { compareUsage, estimateHandoff, parseUsage, thresholds, tokenNumber, type Usage } from "./usage";

const fmt = (n: number) => n.toLocaleString("ko-KR");
const fields = [
  ["total", "전체 사용량", "예: 591.5k"],
  ["capacity", "전체 한도", "예: 1m"],
  ["messages", "대화 (Messages)", "예: 418.4k"],
] as const;

export function TokenPanel({ mode, text }: { text: string; mode: "simple" | "detailed" }) {
  const [input, setInput] = useState<Usage>(() => parseUsage(""));
  const [amounts, setAmounts] = useState({ simple: "", detailed: "" });
  const manual = amounts[mode];
  const [cleared, setCleared] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [turns, setTurns] = useState("");
  const estimate = estimateHandoff(text);
  const automatic = !manual.trim() && estimate !== null;
  const handoff = manual.trim() ? tokenNumber(manual) : estimate;
  const { total, messages, percent, level, after, difference, invalid } = compareUsage(input, handoff);
  const hasData = total !== null || messages !== null || percent !== null;
  const error = invalid || (!!manual.trim() && handoff === null);
  const warning = level === "urgent" || level === "recommend";
  const rationale = percent !== null && percent >= thresholds.used
    ? "전체 한도의 " + fmt(Math.floor(percent * 10) / 10) + "%를 사용했어요."
    : messages !== null && messages >= thresholds.messages ? "대화만 " + fmt(messages) + "토큰이에요." : "";

  function read(raw: string) {
    const parsed = parseUsage(raw);
    setInput(parsed);
    setFeedback(parsed.total || parsed.messages || parsed.percent !== null
      ? "읽어 온 숫자를 확인해 주세요." : "숫자를 읽지 못했어요. 아래에 직접 입력해 주세요.");
  }

  return <section className="usage">
    <div className="line">
      <h2>이사할 때가 됐나요?</h2>
      <span className="optional">출처 · {hasData ? "측정" : "횟수"}</span>
    </div>
    <p>Claude에서는 아래에 결과를 붙여 넣거나 숫자를 직접 입력하세요. ChatGPT 일반 대화에서는 토큰을 잴 수 없어 대화 횟수로 길이를 짐작해요.</p>
    <label>Claude 앱의 /context 결과
      <textarea rows={2} className="usage-paste" value="" spellCheck={false}
        placeholder="Tokens: 591.5k / 1m (59%), Messages | 418.4k"
        onPaste={e => { e.preventDefault(); read(e.clipboardData.getData("text")); }}
        onChange={e => read(e.target.value)} />
    </label>
    <small role="status">{feedback || "숫자만 가져오고 붙여 넣은 원문은 보관하지 않아요."}</small>
    <div className="fields">
      {fields.map(([key, label, placeholder]) => <label key={key}>{label}
        <input type="text" autoComplete="off" value={input[key]} placeholder={placeholder}
          onChange={e => {
            setInput({ ...input, [key]: e.target.value, percent: key === "messages" ? input.percent : null });
            setFeedback("");
          }} />
      </label>)}
      <label>인수인계 글 토큰{automatic ? " · 추정" : manual.trim() ? " · 직접 입력" : ""}
        <input type="text" autoComplete="off" value={automatic && !cleared ? String(estimate) : manual}
          onFocus={e => e.target.select()} onBlur={() => setCleared(false)}
          placeholder={estimate === null ? "글을 넣으면 자동 계산" : fmt(estimate)}
          onChange={e => {
            setCleared(!e.target.value);
            setAmounts({ ...amounts, [mode]: e.target.value });
          }} />
      </label>
    </div>
    <div className="line usage-source">
      <small>인수인계 글만 글자 수로 추정해요. 직접 고친 숫자를 지우면 다시 자동 계산해요.</small>
      <button onClick={() => { setInput(parseUsage("")); setAmounts({ simple: "", detailed: "" }); setTurns(""); setFeedback(""); }}>입력값 지우기</button>
    </div>
    {!hasData && <details><summary>대화 횟수만 알아요{turns && ` (${turns}회)`}</summary>
      <label>대화 횟수<input type="number" min="0" value={turns} onChange={e => setTurns(e.target.value)} /></label>
      <small>횟수만으로는 토큰이나 이사 시점을 판단하지 않아요.</small>
    </details>}
    {error ? <p role="alert">숫자와 단위를 확인하세요. 대화 ≤ 전체 사용량 ≤ 전체 한도여야 해요.</p> :
      <div aria-live="polite">
        {warning && <article className={level === "urgent" ? "urgent" : ""}>
          <b>{level === "urgent" ? "지금 새 대화로 옮기는 걸 권해요." : "새 대화로 이사를 준비해 보세요."}</b>
          <div>{rationale}</div>
        </article>}
        {level === "normal" && <p>입력한 수치에서는 이사 권장 기준에 도달하지 않았어요.</p>}
        {hasData && <>
          <h3>다음 메시지 한 번에 읽는 양</h3>
          <dl>
            <div><dt>계속하기</dt><dd>{total === null ? "—" : fmt(total)}</dd></div>
            <div className={difference !== null && difference > 0 ? "best" : ""}>
              <dt>옮긴 뒤{automatic && after !== null && " · 추정"}</dt>
              <dd>{after === null ? "—" : fmt(after)}</dd>
            </div>
          </dl>
          {difference === null ? <p>{messages === null ? "대화(Messages) 토큰이 없어 절감량을 계산하지 않아요."
            : total === null ? "전체 사용량을 입력하면 비교할 수 있어요."
            : "인수인계 글을 붙여 넣거나 토큰 수를 입력해 주세요."}</p>
            : <p className="saving">{automatic && "추정 · "}{difference === 0 ? "읽는 양이 같아요." :
              fmt(Math.abs(difference)) + "토큰 " + (difference > 0 ? "줄어들어요." : "늘어나요.")}</p>}
          <small>옮긴 뒤 = 전체 사용량 − 대화 + 인수인계 글. 요금이 아니에요.</small>
        </>}
      </div>}
    <small>대화 {fmt(thresholds.messages)}토큰 또는 전체 {thresholds.used}%부터 이사를 권하고,
      전체 {thresholds.urgent}%부터는 바로 옮기기를 권해요.</small>
  </section>;
}
