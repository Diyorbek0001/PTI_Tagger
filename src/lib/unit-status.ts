const reassignmentWords = ['inactive', 'hometime', 'home time', 'terminated'];
// "home" counts only as a whole word, so a name like "Homer" is not flagged.
const reassignmentWholeWords = /\bhome\b/;

export function groupNeedsReassignment(title: string | null | undefined) {
  const normalized = title?.toLowerCase() ?? '';
  return reassignmentWords.some(word => normalized.includes(word)) || reassignmentWholeWords.test(normalized);
}
