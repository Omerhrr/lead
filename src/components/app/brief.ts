import type { Field } from "./kit"

export const BRIEF: Field[] = [
  { name: "name", label: "Campaign name", required: true },
  { name: "targetRole", label: "Who you want to reach", required: true, placeholder: "Founder, Operations Manager" },
  { name: "offer", label: "What you offer", type: "area", required: true },
  { name: "customerProblem", label: "Problem it solves", type: "area", required: true },
  { name: "targetGeography", label: "Where", placeholder: "Lagos" },
  { name: "targetCompanySize", label: "Company size" },
  { name: "keywords", label: "Industries and keywords" },
  { name: "exampleClients", label: "Example clients" },
  { name: "positiveCriteria", label: "Good signs" },
  { name: "negativeCriteria", label: "Rule out" },
  { name: "instructions", label: "How to write", type: "area" },
  { name: "followupInstructions", label: "Follow-up guidance", type: "area" },
  { name: "language", label: "Language", placeholder: "English" },
]
