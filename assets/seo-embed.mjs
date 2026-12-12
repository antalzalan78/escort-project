export function validateManifest(manifest) {
  if (manifest?.kind !== 'separate-data-v1' || manifest.version !== 1) throw Error('Érvénytelen dashboard-manifeszt.');
  for (const asset of [manifest.html,manifest.snapshot]) {
    if (!asset || typeof asset.path!=='string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(asset.path) || !/^[a-f0-9]{64}$/.test(asset.sha256)) throw Error('Érvénytelen dashboard-fájl.');
  }
  return manifest;
}
export function embedSnapshot(html, snapshot) {
  const safeSnapshot=JSON.stringify(snapshot).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
  const pattern=/(<script\s+type=["']application\/json["']\s+id=["']data-app-reviewed-snapshot["']>)[\s\S]*?(<\/script>)/i;
  if (!pattern.test(html)) throw Error('Hiányzik a dashboard adatmezője.');
  // Use a replacement function: source queries can contain literal $&, $1, etc.
  html=html.replace(pattern,(_,open,close)=>open+safeSnapshot+close);
  html=html.replace(/<meta\s+name=["']data-app-local-snapshot["'][^>]*>\s*/i,'');
  const guard='<script>(function(){["pushState","replaceState"].forEach(function(method){var original=history[method].bind(history);history[method]=function(state,title,url){try{return original(state,title,url)}catch(error){if(location.href==="about:srcdoc")return;throw error}}})})();<\/script>';
  return html.replace(/<\/head>/i,()=>guard+'</head>');
}
