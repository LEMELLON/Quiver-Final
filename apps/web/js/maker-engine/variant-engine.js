// Ported from online-quiz-maker (variant-generation.js).
// On-demand sibling variant generation, PRESERVE/BLANK choice regeneration, and stem rewriting.

import { callAi, ensureProviderReady } from './ai-provider.js';
import { safeParseAIJson } from './prompt-builders.js';
import { cleanExtractedText } from './text-utils.js';

const SINGLE_VARIANT_SYSTEM_PROMPTS = {
  rephrased: `You are a quiz-writing assistant embedded in a document-to-quiz tool. You'll be given a target term/concept and a passage of context. Write ONE new "rephrased" multiple-choice question variant testing the same target term.

Rules (follow strictly):
1. It must be a differently-worded conceptual or scenario-style question — ask about the term from a different angle, never just reword the given context.
2. SELF-CONTAINED: the question stem must be understandable with no access to the source document.
3. Base it strictly on the given context — never introduce facts that are not present in it.
4. 4 unique answer choices by default (never fewer than 2), with exactly one correct answer.
5. OUTPUT FORMAT: reply with ONLY a single JSON object, no markdown code fences:
{
  "questionText": "string",
  "choices": ["string", "string", "string", "string"],
  "correctAnswerIndex": 0
}`,

  mcq: `You are a quiz-writing assistant embedded in a document-to-quiz tool. You'll be given a target term/concept and a passage of context. Write ONE new multiple-choice question testing the same target term.

Rules:
1. SELF-CONTAINED: understandable with no access to the source document.
2. Base it strictly on the given context.
3. 4 unique answer choices with exactly one correct answer.
4. OUTPUT FORMAT: reply with ONLY a single JSON object, no markdown code fences:
{
  "questionText": "string",
  "choices": ["string", "string", "string", "string"],
  "correctAnswerIndex": 0
}`,

  true_false: `You are a quiz-writing assistant embedded in a document-to-quiz tool. You'll be given a target term/concept and a passage of context. Write ONE new "true/false" question variant testing the same target term.

Rules (follow strictly):
1. It must be a single declarative statement derived from the context (which may be true or false).
2. SELF-CONTAINED: understandable with no access to the source document.
3. Base it strictly on the given context.
4. Choices are exactly ["True", "False"].
5. OUTPUT FORMAT: reply with ONLY a single JSON object, no markdown code fences:
{
  "questionText": "string",
  "choices": ["True", "False"],
  "correctAnswerIndex": 0
}`,

  checkbox: `You are a quiz-writing assistant embedded in a document-to-quiz tool. You'll be given a target term/concept and a passage of context. Write ONE new "Category Selection" ("select all that apply") question variant testing the same target term where more than one choice is correct.

Rules (follow strictly):
1. Ask the reader to identify ALL correct items from a category, list, or classification.
2. SELF-CONTAINED and strictly grounded in the given context.
3. 4 choices by default (more if the context enumerates more correct sub-items), at least 2 correct indices and at least 1 plausible incorrect distractor.
4. OUTPUT FORMAT: reply with ONLY a single JSON object, no markdown code fences:
{
  "questionText": "string",
  "choices": ["string", "string", "string", "string"],
  "correctAnswerIndices": [0, 1]
}`,

  sentence: `You are a quiz-writing assistant embedded in a document-to-quiz tool. Write ONE short-answer / fill-in-the-blank ("sentence") question testing the given target term/concept based strictly on the context.

OUTPUT FORMAT: reply with ONLY a single JSON object, no markdown code fences:
{
  "questionText": "string",
  "expectedTextAnswers": ["string"]
}`,

  situational: `You are a quiz-writing assistant embedded in a document-to-quiz tool. Write ONE realistic situational/scenario-based multiple-choice question testing the given target term/concept based strictly on the context.

OUTPUT FORMAT: reply with ONLY a single JSON object, no markdown code fences:
{
  "questionText": "string — realistic scenario + question",
  "choices": ["string", "string", "string", "string"],
  "correctAnswerIndex": 0
}`,
};

const REGENERATE_CHOICES_SYSTEM_PROMPTS = {
  mcq: `You are a quiz-writing assistant. You'll be given a question stem plus its target term/concept, optional source context, and the CURRENT choice list. Do NOT change or rewrite the question stem.

The current choice list is given one per line as either "[i] PRESERVE: <text>" (copy into your output EXACTLY as given, unchanged) or "[i] BLANK" (empty — invent a new choice for this slot). Exactly one choice overall must be correct. Fill every BLANK slot with either the correct answer (if not already among PRESERVE choices) or a plausible incorrect distractor.

OUTPUT FORMAT: reply with ONLY a single JSON object, no markdown fences:
{
  "choices": ["string", "string", "string", "string"],
  "correctAnswerIndex": 0
}`,

  checkbox: `You are a quiz-writing assistant. You'll be given a "select all that apply" question stem plus its target term/concept, optional source context, and the CURRENT choice list. Do NOT rewrite the question stem.

Copy every "[i] PRESERVE: <text>" choice back verbatim, and fill every "[i] BLANK" slot with a correct sub-item or plausible distractor. At least 2 choices overall must be correct.

OUTPUT FORMAT: reply with ONLY a single JSON object, no markdown fences:
{
  "choices": ["string", "string", "string", "string"],
  "correctAnswerIndices": [0, 1]
}`,

  true_false: `You are a quiz-writing assistant. Decide whether the given true/false statement is True (0) or False (1) based strictly on the given context. Do NOT rewrite the statement.

OUTPUT FORMAT: reply with ONLY a single JSON object:
{
  "choices": ["True", "False"],
  "correctAnswerIndex": 0
}`,
};

const REWRITE_STEM_PROMPT = `You are a quiz-writing assistant. Rewrite the given question stem so it is clearer, self-contained, and tests the same answer without changing the factual meaning.
Return ONLY a single JSON object:
{
  "questionText": "string"
}`;

export async function generateVariantQuestion(q, mode) {
  ensureProviderReady();
  const contextText = q.source_snippet || q.question_snippet || q.defaultVariant?.question_text || '';
  if (!contextText.trim()) {
    throw new Error("Add a source snippet or fill in a question first — there's nothing to generate from yet.");
  }

  const promptKey = SINGLE_VARIANT_SYSTEM_PROMPTS[mode] ? mode : 'rephrased';
  const systemPrompt = SINGLE_VARIANT_SYSTEM_PROMPTS[promptKey];
  const existingStem = q.defaultVariant?.question_text ? `\nExisting question to avoid repeating: "${q.defaultVariant.question_text}"` : '';
  const userPrompt = `Target term: "${q.target_term || '(infer from context)'}"
Context (use ONLY this for facts):
"""
${contextText}
"""${q.answer_snippet ? `\nKnown answer snippet: "${q.answer_snippet}"` : ''}${existingStem}

Generate the question variant now, and return only the JSON object.`;

  const rawText = await callAi(systemPrompt, userPrompt, { json: true });
  const parsed = safeParseAIJson(rawText);
  if (!parsed || typeof parsed.questionText !== 'string' || !parsed.questionText.trim()) {
    throw new Error('The AI response was not a usable question variant. Try again.');
  }

  const questionText = cleanExtractedText(parsed.questionText);
  const vType = mode === 'rephrased' ? 'mcq' : mode;

  if (vType === 'sentence') {
    const expected = Array.isArray(parsed.expectedTextAnswers)
      ? parsed.expectedTextAnswers.map((s) => cleanExtractedText(String(s))).filter(Boolean)
      : [];
    if (!expected.length && (q.answer_snippet || q.target_term)) {
      expected.push(cleanExtractedText(q.answer_snippet || q.target_term));
    }
    return {
      variant_type: 'sentence',
      stem_style: 'blank',
      question_text: questionText,
      choices: [],
      correct_answer_index: null,
      correct_answer_indices: null,
      expected_text_answers: expected,
    };
  }

  const choices = Array.isArray(parsed.choices)
    ? parsed.choices.map((c) => cleanExtractedText(String(c ?? ''))).filter(Boolean)
    : [];
  if (vType === 'true_false' && choices.length !== 2) {
    throw new Error('The AI response did not return True/False choices.');
  }
  if (choices.length < 2) {
    throw new Error('The AI response did not return enough choices.');
  }

  if (vType === 'checkbox') {
    const indices = Array.isArray(parsed.correctAnswerIndices)
      ? Array.from(new Set(parsed.correctAnswerIndices.map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < choices.length)))
      : [];
    if (!indices.length) throw new Error('The AI response did not include correctAnswerIndices.');
    return {
      variant_type: 'checkbox',
      stem_style: 'category',
      question_text: questionText,
      choices,
      correct_answer_index: null,
      correct_answer_indices: indices.sort((a, b) => a - b),
      expected_text_answers: null,
    };
  }

  const idx = Number(parsed.correctAnswerIndex);
  if (!Number.isInteger(idx) || idx < 0 || idx >= choices.length) {
    throw new Error('The AI response had an invalid correctAnswerIndex.');
  }

  return {
    variant_type: vType,
    stem_style: mode === 'rephrased' ? 'rephrased' : (vType === 'situational' ? 'scenario' : (vType === 'true_false' ? 'statement' : 'blank')),
    question_text: questionText,
    choices,
    correct_answer_index: idx,
    correct_answer_indices: null,
    expected_text_answers: null,
  };
}

export async function regenerateChoicesForQuestion(q) {
  ensureProviderReady();
  const v = q.defaultVariant;
  const key = q.answerKey || {};
  const vType = v?.variant_type || 'mcq';
  if (!v?.question_text?.trim()) {
    throw new Error("Fill in the question stem first — there's nothing to base choices on yet.");
  }

  const choices = Array.isArray(v.choices) && v.choices.length ? v.choices : ['', '', '', ''];
  const emptyIndices = choices.reduce((acc, c, i) => {
    if (!c || !String(c).trim()) acc.push(i);
    return acc;
  }, []);

  // Prototype PRESERVE/BLANK behavior when any slot is empty; if all slots are filled,
  // preserve the correct answer slot(s) and regenerate the remaining distractor slots.
  let slotsToRegen = emptyIndices;
  if (slotsToRegen.length === 0 && vType !== 'true_false') {
    if (vType === 'checkbox') {
      const correctSet = new Set(Array.isArray(key.correct_answer_indices) ? key.correct_answer_indices : []);
      slotsToRegen = choices.map((_, i) => i).filter((i) => !correctSet.has(i));
    } else {
      const correctIdx = Number.isInteger(key.correct_answer_index) ? key.correct_answer_index : 0;
      slotsToRegen = choices.map((_, i) => i).filter((i) => i !== correctIdx);
    }
    if (slotsToRegen.length === 0) slotsToRegen = choices.map((_, i) => i);
  }

  const regenSet = new Set(slotsToRegen);
  const choiceCount = vType === 'true_false' ? 2 : choices.length;
  const promptKey = REGENERATE_CHOICES_SYSTEM_PROMPTS[vType] ? vType : 'mcq';
  const systemPrompt = REGENERATE_CHOICES_SYSTEM_PROMPTS[promptKey];
  const contextText = q.answer_snippet || q.source_snippet || q.question_snippet || '';
  const currentChoicesListing = vType === 'true_false'
    ? ''
    : `\nCurrent choices:\n${choices.map((c, i) => (regenSet.has(i) ? `[${i}] BLANK` : `[${i}] PRESERVE: "${c}"`)).join('\n')}`;

  const userPrompt = `Question stem (do not rewrite this): "${v.question_text}"
Target term / correct answer hint: "${q.target_term || '(infer from context)'}"${contextText ? `\nSource context (use ONLY this for facts):\n"""\n${contextText}\n"""` : ''}
${vType === 'true_false' ? '' : `\nProduce exactly ${choiceCount} choices (not more, not fewer).`}${currentChoicesListing}
Generate the choices now, and return only the JSON object.`;

  const rawText = await callAi(systemPrompt, userPrompt, { json: true });
  const parsed = safeParseAIJson(rawText);
  if (!parsed || !Array.isArray(parsed.choices) || parsed.choices.length !== choiceCount) {
    throw new Error('The AI response was not a usable set of choices. Try again.');
  }
  let nextChoices = parsed.choices.map((c) => cleanExtractedText(String(c ?? '')));
  if (nextChoices.some((c) => !c)) {
    throw new Error('The AI response included an empty choice. Try again.');
  }
  if (vType !== 'true_false') {
    nextChoices = nextChoices.map((c, i) => (regenSet.has(i) ? c : choices[i]));
  }

  if (vType === 'checkbox') {
    const indices = Array.isArray(parsed.correctAnswerIndices)
      ? Array.from(new Set(parsed.correctAnswerIndices.map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < choiceCount)))
      : [];
    if (!indices.length) throw new Error('The AI response did not include correctAnswerIndices.');
    return { choices: nextChoices, correct_answer_indices: indices.sort((a, b) => a - b) };
  }

  const idx = Number(parsed.correctAnswerIndex);
  if (!Number.isInteger(idx) || idx < 0 || idx >= choiceCount) {
    throw new Error('The AI response had an invalid correctAnswerIndex.');
  }
  return { choices: nextChoices, correct_answer_index: idx };
}

export async function rewriteQuestionStem(q) {
  ensureProviderReady();
  const currentStem = q.defaultVariant?.question_text || '';
  const contextText = q.source_snippet || q.question_snippet || '';
  const userPrompt = `Current question stem: "${currentStem}"
Target term / answer: "${q.target_term || q.answer_snippet || ''}"
${contextText ? `Source context:\n"""\n${contextText}\n"""` : ''}

Return only the JSON object.`;

  const rawText = await callAi(REWRITE_STEM_PROMPT, userPrompt, { json: true, purpose: 'rewrite' });
  const parsed = safeParseAIJson(rawText);
  const nextStem = cleanExtractedText(parsed?.questionText || '');
  if (!nextStem) throw new Error('The AI did not return a rewritten stem.');
  return nextStem;
}
