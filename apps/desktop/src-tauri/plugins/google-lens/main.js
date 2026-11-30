// "lens" opens Google Lens; "lens https://…/photo.jpg" searches that image.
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
  return [{ title: "Open Google Lens", subtitle: "Upload or paste an image to search it", url: "https://lens.google.com/" }];
});
