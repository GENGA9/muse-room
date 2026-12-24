export const PAGE_POLICY =
  "default-src 'self'; style-src 'unsafe-inline'; img-src data:; object-src 'none'; base-uri 'none'; form-action 'self'";

export const WAIT_SCRIPT = `const stamp = document.querySelector("time[datetime]");
if (stamp) stamp.textContent = new Date(stamp.dateTime).toLocaleString("ko-KR");
const openWhenReady = async () => {
  try {
    const response = await fetch("/__bridge/state", { cache: "no-store" });
    if (response.ok) {
      const state = await response.json();
      if (state.connected && state.room !== "down" && state.room !== "refused") return location.reload();
    }
  } catch {}
  setTimeout(openWhenReady, 3000);
};
setTimeout(openWhenReady, 3000);
`;

const STYLE = `body{margin:0;min-height:100vh;display:grid;place-items:center;background:linear-gradient(160deg,#eef4ff,#f8f6fb);font:16px/1.6 system-ui,sans-serif;color:#2b3245}
main{box-sizing:border-box;width:min(34rem,92vw);margin:1rem 0;padding:1.75rem;border-radius:1.25rem;background:#ffffffd9;box-shadow:0 1rem 3rem #5a6b9a26;display:grid;gap:.85rem;overflow-wrap:anywhere}
h1{margin:0;font-size:1.3rem}h2{margin:.6rem 0 0;font-size:1rem}p,ol,ul{margin:0;color:#4a5368;font-size:.92rem}
p.error{color:#b3261e}p.good{color:#1c6b3f}
textarea,input,button{font:inherit;box-sizing:border-box;width:100%;padding:.6rem .75rem;border-radius:.7rem;border:1px solid #c9d1e4}
textarea{resize:vertical;font:13px/1.5 ui-monospace,Consolas,monospace;word-break:break-all}
code{font-family:ui-monospace,Consolas,monospace;font-size:.85rem}
button{border:0;background:#4a67c8;color:#fff;cursor:pointer}a{color:#3953ad}
form{display:grid;gap:.6rem}`;

export const escapeHtml = (text) =>
  String(text).replace(/[&<>"']/g, (letter) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[letter]);

function htmlPage(title, body, { script } = {}) {
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="icon" href="data:,">
<style>${STYLE}</style>
</head>
<body>
<main>
${body}
</main>
${script ? `<script src="${script}" defer></script>` : ""}
</body>
</html>
`;
}

export function waitingPage({ paired, roomProblem, lastConnectedAt }) {
  const last = lastConnectedAt
    ? `마지막 연결: <time datetime="${escapeHtml(lastConnectedAt)}">${escapeHtml(lastConnectedAt)}</time>`
    : "아직 한 번도 연결된 적이 없습니다.";
  const headline = roomProblem === "refused" ? "뮤즈 방이 접속을 거절합니다" : roomProblem === "down" ? "뮤즈 방 서버가 꺼져 있습니다" : "뮤즈 쪽 연결을 기다리는 중";
  const todo = !paired
    ? `<li><a href="/__bridge/setup">짝짓기 화면</a>에서 NAS 공개 키를 뮤즈에게 알려 주고, 뮤즈의 공개 키를 넣으세요.</li>`
    : roomProblem
      ? `<li>뮤즈에게 <code>bash install.sh</code> 로 방을 다시 켜 달라고 하세요.</li>`
      : `<li>뮤즈에게 <code>bash bridge.sh status</code> 를 확인하고, 꺼져 있으면 <code>bash bridge.sh start</code> 를 실행해 달라고 하세요.</li>
<li>뮤즈 화면에 네트워크 접속 승인 요청이 떠 있으면 승인하세요.</li>`;
  return htmlPage(
    "뮤즈 룸 연결 대기",
    `<h1>${headline}</h1>
<p>${last}</p>
<h2>할 일</h2>
<ul>${todo}</ul>
<p>연결되면 이 화면이 저절로 방으로 바뀝니다.</p>
<p><a href="/__bridge/setup">짝짓기·연결 상태 보기</a></p>`,
    { script: "/__bridge/wait.js" },
  );
}

export function setupPage({ nasKey, museKey, connected, lastConnectedAt, notice, failed }) {
  return htmlPage(
    "뮤즈 룸 다리 설정",
    `<h1>뮤즈 룸 다리 설정</h1>
<p class="${connected ? "good" : ""}">${connected ? "뮤즈 쪽과 연결되어 있습니다." : "뮤즈 쪽과 연결되어 있지 않습니다."}${lastConnectedAt ? ` (마지막 연결 ${escapeHtml(lastConnectedAt)})` : ""}</p>
${notice ? `<p class="${failed ? "error" : "good"}" role="alert">${escapeHtml(notice)}</p>` : ""}
<h2>1. NAS 공개 키 (뮤즈에게 붙여 넣으세요)</h2>
<textarea readonly rows="3" aria-label="NAS 공개 키">${escapeHtml(nasKey)}</textarea>
<h2>2. 뮤즈 공개 키 (뮤즈가 알려 준 한 줄)</h2>
<form method="post" action="/__bridge/pair">
<textarea name="key" rows="3" aria-label="뮤즈 공개 키" placeholder="mbr1-muse:..." required>${escapeHtml(museKey ?? "")}</textarea>
${museKey ? `<p>등록된 키를 다른 키로 바꾸려면 보기 암호를 다시 입력하세요.</p>
<input type="password" name="password" autocomplete="off" aria-label="보기 암호 다시 입력">` : ""}
<button type="submit">저장</button>
</form>
<p><a href="/">방으로 가기</a></p>`,
  );
}

export function noticePage(title, lines) {
  return htmlPage(title, `<h1>${escapeHtml(title)}</h1>${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("\n")}`);
}
