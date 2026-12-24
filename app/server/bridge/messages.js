const PROBLEMS = {
  "proxy-timeout": "프록시가 응답하지 않습니다. 접속 승인 요청이 떠 있는지 확인하세요.",
  "connect-timeout": "NAS에서 응답이 없습니다. NAS 주소와 Tailscale 규칙을 확인하세요.",
  ECONNREFUSED: "연결이 거절됐습니다. NAS의 다리 컨테이너와 터널 포트를 확인하세요.",
  ENOTFOUND: "주소를 찾지 못했습니다. NAS 주소를 확인하세요.",
  "invalid-proxy": "HTTPS_PROXY 값을 해석하지 못했습니다.",
  "handshake-refused": "NAS가 거절했습니다. NAS 설정 화면에 뮤즈 공개 키를 넣었는지 확인하세요.",
  "handshake-untrusted-peer": "상대의 키가 등록한 NAS 공개 키와 다릅니다. NAS 공개 키로 다시 pair 하세요.",
  "handshake-version-mismatch": "NAS와 뮤즈의 다리 버전이 다릅니다. 양쪽을 업데이트하세요.",
  "handshake-closed": "확인 중에 상대가 연결을 끊었습니다. NAS 주소의 포트가 터널 포트인지 확인하세요.",
  "handshake-timeout": "확인 응답이 없습니다. NAS 주소의 포트가 터널 포트인지 확인하세요.",
  disconnected: "연결이 끊겼습니다. 다시 연결합니다.",
};

export function describeProblem({ code, status }) {
  if (code === "proxy-status") {
    return status === 407
      ? "프록시 인증에 실패했습니다 (407). bash bridge.sh start 로 다시 켜세요."
      : `프록시가 연결을 거절했습니다 (HTTP ${status}). 접속 승인과 Tailscale 규칙을 확인하세요.`;
  }
  return PROBLEMS[code] ?? `연결에 실패했습니다 (${code}).`;
}
