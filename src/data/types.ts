export interface Experience {
  id: string
  role: string
  company: string
  start: string
  end: string
  location: string
  bullets: string[]
}

export interface Project {
  id: string
  name: string
  start: string
  end: string
  location: string
  description: string
}

export interface Achievement {
  id: string
  title: string
  description: string
}

export interface SectionItem {
  id: string
  title: string
  subtitle: string
  start: string
  end: string
  location: string
  description: string
}

export interface CustomSection {
  id: string
  title: string
  column: 'main' | 'side'
  items: SectionItem[]
}

export interface Resume {
  name: string
  title: string
  phone: string
  email: string
  portfolioLabel: string
  portfolioUrl: string
  location: string
  summary: string
  experience: Experience[]
  projects: Project[]
  skills: string[]
  achievements: Achievement[]
  /** Extra sections such as Education, Certifications or Languages. */
  sections: CustomSection[]
  accent: string
}
