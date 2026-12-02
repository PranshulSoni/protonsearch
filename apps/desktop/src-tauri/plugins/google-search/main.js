// "g <words>" (prefix from config) offers a Google search for the words.
protonsearch.onSearch((query) => {
  const prefix = String(protonsearch.config.prefix || "g").trim().toLowerCase();
  const lower = query.toLowerCase();
  if (!prefix || !lower.startsWith(prefix + " ")) return [];
  const words = query.slice(prefix.length + 1).trim();
  if (!words) return [];
  return [
    {
      title: `Search Google for “${words}”`,
      subtitle: "Google Search",
      url: "https://www.google.com/search?q=" + encodeURIComponent(words),
    },
  ];
});
