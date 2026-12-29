/** Preview iframe strips `<a download>`. Open a top-level tab that can actually save. */
export function saveBlobFile(url: string, name: string) {
  const framed = window.parent !== window;
  const clickAnchor = (href: string, downloadName?: string, blank = false) => {
    const a = document.createElement("a");
    a.href = href;
    if (downloadName) a.download = downloadName;
    if (blank) {
      a.target = "_blank";
      a.rel = "noopener";
    }
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  if (!framed) {
    clickAnchor(url, name);
    return;
  }

  const isVideo = /\.(mp4|webm|mov)$/i.test(name);
  const safe = name.replace(/[<>&"'\\]/g, "_");
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <title>${safe}</title>
  <style>
    html,body{margin:0;background:#101113;color:#f1f2f4;font:15px/1.45 "Public Sans",-apple-system,system-ui,sans-serif}
    main{min-height:100vh;display:grid;place-items:center;gap:18px;padding:28px;box-sizing:border-box}
    a{display:inline-flex;background:#f1f2f4;color:#101113;text-decoration:none;padding:12px 18px;border-radius:8px;font-weight:600}
    video{width:min(960px,100%);border-radius:10px;background:#0c0d0f}
  </style>
</head>
<body>
  <main>
    <a id="dl" href="${url}" download="${safe}">Download ${safe}</a>
    ${isVideo ? `<video src="${url}" controls playsinline></video>` : `<p>${safe}</p>`}
  </main>
  <script>document.getElementById("dl").click();</script>
</body>
</html>`;
  const page = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  const tab = window.open(page, "_blank");
  if (!tab) clickAnchor(url, name, true);
}
