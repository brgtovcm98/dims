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
  lineOf,
  serializeTemplateHtml,
  type TemplateAnalysis,
  type TemplateFace,
  type TemplateIssue,
  type TemplateIssueCode
} from './template.js';
export {
  NOTE_TYPE_CSS_MAX_BYTES,
  TEMPLATE_FACE_MAX_BYTES,
  toStoredNoteTypeDefinition,
  validateNoteTypeDefinition,
  type NoteTypeValidationCode,
  type NoteTypeValidationIssue,
  type NoteTypeValidationResult
} from './validate.js';
