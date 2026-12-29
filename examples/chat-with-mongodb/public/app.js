// The chat page: sends a question, then reads the streamed answer
// (server-sent events over fetch). Text from the model is only ever inserted
// as text nodes, never as HTML.
const thread = document.getElementById("thread");
const form = document.getElementById("ask");
const input = document.getElementById("question");
const button = document.getElementById("send");
// The conversation so far, sent with each question so follow-ups make sense.
const history = [];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Renders "see [1] and [2]" with the numbers as small citation marks. */
function renderAnswer(target, text) {
  target.replaceChildren();
  for (const part of text.split(/(\[\d+\])/)) {
    const cite = /^\[(\d+)\]$/.exec(part);
    target.append(cite ? el("sup", "cite", cite[1]) : document.createTextNode(part));
  }
}

function renderSources(bubble, sources) {
  if (sources.length === 0) return;
  const box = el("div", "sources");
  for (const s of sources) {
    const row = el("div", "source");
    row.append(el("span", "n", `[${s.n}]`), el("b", "", s.title));
    if (s.page) row.append(el("span", "page", `page ${s.page}`));
    row.append(document.createTextNode(` · ${s.docId}`));
    box.append(row);
  }
  bubble.append(box);
}

/** Yields { event, data } from a server-sent event stream. */
async function* readEvents(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    let end;
    while ((end = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const event = /^event: (.*)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (event && data) yield { event, data: JSON.parse(data) };
    }
  }
}

async function ask(question) {
  document.getElementById("empty")?.remove();
  thread.append(el("div", "msg user", question));
  const bubble = el("div", "msg bot thinking");
  const text = el("div", "text");
  bubble.append(text);
  thread.append(bubble);
  bubble.scrollIntoView({ behavior: "smooth" });

  button.disabled = true;
  let answer = "";
  let sources = [];
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, history }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error ?? `Request failed (${res.status}).`);
    }
    for await (const { event, data } of readEvents(res)) {
      if (event === "sources") sources = data;
      if (event === "token") {
        answer += data;
        renderAnswer(text, answer);
      }
      if (event === "error") throw new Error(data.error);
    }
    bubble.classList.remove("thinking");
    renderSources(bubble, sources);
    history.push(
      { role: "user", content: question },
      { role: "assistant", content: answer },
    );
    history.splice(0, history.length - 10); // the server only uses the last 10 anyway
  } catch (err) {
    bubble.classList.remove("thinking");
    bubble.classList.add("error");
    text.textContent = err.message;
  } finally {
    button.disabled = false;
    input.focus();
  }
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  const question = input.value.trim();
  if (!question || button.disabled) return;
  input.value = "";
  ask(question);
});

for (const chip of document.querySelectorAll(".chip")) {
  chip.addEventListener("click", () => {
    if (!button.disabled) ask(chip.textContent.trim().replace(/\s+/g, " "));
  });
}
