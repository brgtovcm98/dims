/** Public surface of the note type core module (D 1절, I 3절). */
export {
  BUILTIN_NOTE_TYPES,
  BUILTIN_NOTE_TYPE_IDS,
  builtinNoteType,
  isBuiltinNoteTypeId,
  type BuiltinNoteType,
  type BuiltinNoteTypeId
} from './builtins.js';
export type {
  BlockStyle,
  FieldKind,
  NoteTypeBlock,
  NoteTypeDefinition,
  NoteTypeField,
  NoteTypeTemplate,
  NoteTypeTemplateBlocks,
  NoteTypeTemplateHtml,
  TemplateMode
} from '../../shared/types.js';
export {
  analyzeTemplateFace,
  buildFieldNameMap,
  decompileTemplateHtml,
  lineOf,
  serializeTemplateHtml,
  templatesReferencingField,
  type TemplateAnalysis,
  type TemplateFace,
  type TemplateIssue,
  type TemplateIssueCode
} from './template.js';
export {
  STARTER_CARD_CSS,
  analyzeTemplateCode,
  compileTemplate,
  htmlToBlocksPreview,
  insertFieldReference,
  insertTextAtSelection,
  lineStartOffset,
  starterTemplate,
  starterTemplateFromBlocks,
  starterTemplateFromFields,
  templateToBlocks,
  type CompileTemplateResult,
  type HtmlToBlocksPreview,
  type StarterTemplateCode,
  type StarterTemplateInput,
  type TemplateCodeAnalysis,
  type TemplateCodeInput,
  type TemplateCodeIssue,
  type TemplateCodeSection,
  type TemplateCodeSeverity,
  type TextSelectionResult
} from './html-template.js';
export {
  NOTE_TYPE_CSS_MAX_BYTES,
  TEMPLATE_FACE_MAX_BYTES,
  cssSanitizeWarnings,
  htmlSanitizeWarnings,
  toStoredNoteTypeDefinition,
  validateFieldName,
  validateNoteTypeDefinition,
  type NoteTypeValidationCode,
  type NoteTypeValidationIssue,
  type NoteTypeValidationResult
} from './validate.js';
export { cloneDefinitionWithNewIds } from './clone.js';
export {
  diffVersions,
  planVersionApply,
  type ChangedField,
  type ChangedTemplate,
  type DroppedFieldValue,
  type FieldAttributeChange,
  type TemplateAttributeChange,
  type VersionApplyNote,
  type VersionApplyPlan,
  type VersionApplyVersion,
  type VersionDiff
} from './version-diff.js';
