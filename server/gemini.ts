import { GoogleGenAI } from '@google/genai';
import type { ProjectFile, ProjectStack } from '../src/types/app-builder.ts';
import { sanitizeProjectFilePath } from '../src/utils/builder-logic.ts';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export async function generateProjectCodeWithAI(params: {
  prompt: string;
  stack: ProjectStack;
  packageName: string;
  appName: string;
  existingFiles: ProjectFile[];
  language?: 'ar' | 'en';
}): Promise<{ summary: string; updatedFiles: ProjectFile[] }> {
  const ai = getAiClient();
  const lang = params.language === 'en' ? 'en' : 'ar';

  const contextFiles = params.existingFiles
    .slice(0, 8)
    .map((f) => `--- FILE: ${f.path} ---\n${f.content.slice(0, 3500)}`)
    .join('\n\n');

  const systemInstruction = `You are a senior Android & mobile engineer assisting inside App Builder IDE.
Stack: ${params.stack}
Package Name: ${params.packageName}
App Name: ${params.appName}

Task: Based on the developer's request, return ONLY the files that need to be created or modified, with complete, compilable, bug-free source code.
Rules:
- Keep existing package names (${params.packageName}) and imports valid for Android SDK 34 / Java 17 / Kotlin 1.9 / Flutter 3 / Web.
- Provide full file contents (never ellipses or placeholders).
- Summary language: ${lang === 'ar' ? 'Arabic' : 'English'}.`;

  const responseSchema = {
    type: 'object',
    properties: {
      summary: { type: 'string' },
      updatedFiles: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            content: { type: 'string' },
          },
          required: ['path', 'content'],
        },
      },
    },
    required: ['summary', 'updatedFiles'],
  };

  const interaction = await ai.interactions.create({
    model: 'gemini-3.5-flash-lite',
    system_instruction: systemInstruction,
    input: `Developer Request:\n${params.prompt}\n\nCurrent Project Files:\n${contextFiles}`,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: responseSchema,
    },
    store: false,
  });

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('لم يُرجع المساعد البرمجي نتيجة صالحة.');
  }

  const parsed = JSON.parse(rawText) as {
    summary: string;
    updatedFiles: Array<{ path: string; content: string }>;
  };

  const cleanFiles: ProjectFile[] = [];
  for (const f of parsed.updatedFiles || []) {
    const safe = sanitizeProjectFilePath(f.path);
    if (safe && typeof f.content === 'string') {
      cleanFiles.push({ path: safe, content: f.content });
    }
  }

  return {
    summary: parsed.summary || 'تم تحديث ملفات الكود.',
    updatedFiles: cleanFiles,
  };
}
