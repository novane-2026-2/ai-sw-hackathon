const example = "이 PPT 좀 줄여줘.";
const rewrites = new Map([
  ["slides", "핵심 주장과 근거는 유지하고, 내용이 겹치는 장을 합쳐 슬라이드 수를 줄여줘."],
  ["body", "슬라이드 수와 순서는 유지하고, 각 장의 본문을 핵심 문장 3개 이내로 줄여줘. 수치와 출처는 그대로 남겨줘."],
  ["time", "핵심 메시지와 결론은 유지하고, 발표 대본을 5분 분량으로 줄여줘."],
]);
const steps = {
  welcome: [1, "GHOST와 첫 코칭 연습"],
  review: [2, "초안 검토하기"],
  apply: [3, "개선안 적용하고 되돌리기"],
  ready: [4, "내 초안 검토하기"],
};

export function createTutorial(view, onExit) {
  const find = id => view.querySelector("#" + id);
  const scroll = view.parentElement;
  const panels = view.querySelectorAll("[data-tutorial-step]");
  const drafts = view.querySelectorAll("[data-tutorial-draft]");
  let step, reviewed, rewrite, edit;

  function render() {
    const [number, title] = steps[step];
    find("tutorialProgress").textContent = number + " / 4 단계";
    find("tutorialTitle").textContent = title;
    for (const panel of panels) panel.hidden = panel.dataset.tutorialStep !== step;
    for (const draft of drafts) draft.textContent = edit === "applied" ? rewrite : example;
    find("tutorialReview").hidden = reviewed;
    find("tutorialQuestion").hidden = !reviewed;
    find("tutorialRewrite").textContent = rewrite;
    find("tutorialSuggestion").hidden = edit !== "preview";
    find("tutorialApply").hidden = edit !== "preview";
    find("tutorialBack").hidden = edit === "applied";
    find("tutorialUndo").hidden = edit !== "applied";
    find("tutorialNext").hidden = edit !== "restored";
    find("tutorialFeedback").textContent = edit === "applied"
      ? "연습 입력창에 적용했어. 실제 코칭에서도 전송은 네가 해."
      : edit === "restored" ? "연습 입력창에 원문을 되돌렸어."
        : "바꿀 부분과 유지할 조건을 함께 적으면 원하는 결과에 가까워져.";
    scroll.scrollTop = 0;
  }

  find("tutorialStart").onclick = () => { step = "review"; render(); };
  find("tutorialReview").onclick = () => { reviewed = true; render(); };
  for (const button of view.querySelectorAll("[data-tutorial-choice]")) {
    button.onclick = () => {
      rewrite = rewrites.get(button.dataset.tutorialChoice);
      edit = "preview";
      step = "apply";
      render();
    };
  }
  find("tutorialApply").onclick = () => { edit = "applied"; render(); };
  find("tutorialUndo").onclick = () => { edit = "restored"; render(); };
  find("tutorialBack").onclick = () => { edit = "preview"; step = "review"; render(); };
  find("tutorialNext").onclick = () => { step = "ready"; render(); };
  find("tutorialDone").onclick = find("tutorialSkip").onclick = onExit;

  return {
    reset() {
      step = "welcome";
      reviewed = false;
      rewrite = "";
      edit = "preview";
      render();
    },
  };
}
