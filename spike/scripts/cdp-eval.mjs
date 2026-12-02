// 에뮬레이터 WebView 에 JS 식을 실행해 결과를 출력한다(디버그 빌드 전용).
// 사용 : adb forward tcp:9333 localabstract:webview_devtools_remote_<pid> 후
//        node cdp-eval.mjs "<식>"
const expr = process.argv[2];
const list = await (await fetch('http://127.0.0.1:9333/json')).json();
const target = list.find((t) => t.type === 'page');
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } }));
ws.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id === 1) {
    console.log(JSON.stringify(msg.result?.result?.value ?? msg.result, null, 2));
    ws.close();
  }
});
