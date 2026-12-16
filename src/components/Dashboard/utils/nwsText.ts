/**
 * NWS product text as readable paragraphs: hard-wrapped lines are joined, and the "* WHAT...South winds" bullets
 * become "What: South winds". Pure, so tests pin the conversion.
 */
export function nwsParagraphs(text: string | null | undefined): string[] {
  if (!text) return [];
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map(block => block.split('\n').map(line => line.trim()).filter(Boolean).join(' '))
    .map(block => block.replace(/^\*\s*([A-Z][A-Z /]+?)\s*\.\.\.\s*/, (_, label: string) => `${label.charAt(0)}${label.slice(1).toLowerCase()}: `))
    .filter(Boolean);
}
