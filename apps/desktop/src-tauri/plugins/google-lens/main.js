// "lens https://…/photo.jpg" searches that image. "lens" alone is the built-in
// Google Lens command (select part of the screen), so this plugin adds nothing then.
protonsearch.onSearch((query) => {
  const match = /^lens(?:\s+(.*))?$/i.exec(query.trim());
  if (!match) return [];
  const target = (match[1] || "").trim();
  if (/^https?:\/\/\S+$/i.test(target)) {
    return [
      {
        title: "Search this image with Google Lens",
        subtitle: target,
        url: "https://lens.google.com/uploadbyurl?url=" + encodeURIComponent(target),
      },
    ];
  }
  return [];
});
