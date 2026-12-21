/**
 * Public API of the assistant panel for other screens. The sheet workspace (or anything else) may call:
 *  - openAssistant({ action: 'hint' })        open the panel, optionally with a premade action picked
 *  - setQuestionText(questionId, text)         tell it the statement the user selected in the PDF
 * The panel reads the selected question itself from the store (ProblemSheet.selectedQuestionId).
 */
export { openAssistant, closeAssistant, toggleAssistant, setQuestionText, useAssistantPanel } from './panel';
export type { AssistantProvider, ProviderRequest, SendOptions, SendResult } from './provider';
