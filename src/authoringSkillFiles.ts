import skillBody from '../integrations/skills/draftmatter-authoring/SKILL.md?raw'
import skillMetadata from '../integrations/skills/draftmatter-authoring/agents/openai.yaml?raw'
import skillExamples from '../integrations/skills/draftmatter-authoring/references/examples.md?raw'
import skillProtocol from '../integrations/skills/draftmatter-authoring/references/protocol.md?raw'
import scientificWriting from '../integrations/skills/draftmatter-authoring/references/scientific-writing.md?raw'

export const SKILL_FILES: Record<string, string> = {
  'SKILL.md': skillBody,
  'agents/openai.yaml': skillMetadata,
  'references/examples.md': skillExamples,
  'references/protocol.md': skillProtocol,
  'references/scientific-writing.md': scientificWriting,
}
