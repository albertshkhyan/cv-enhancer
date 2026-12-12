import type { Resume } from './types'

// A fictional sample CV: loaded on first run and by "Reset". Your own CV is kept in data/ (git-ignored).
// Text fields support **bold** markup, rendered as bold in the CV.
export const initialResume: Resume = {
  name: 'Alex Morgan',
  title: 'Software Engineer',
  phone: '+1 555 0100',
  email: 'alex.morgan@example.com',
  portfolioLabel: 'Portfolio',
  portfolioUrl: 'https://example.com',
  location: 'Springfield, USA',
  accent: '#3b6fe0',
  summary:
    '**Senior Frontend & Mobile Engineer** specializing in **React, Next.js and React Native** with **7+ years of experience** building **scalable web and mobile applications**. Experienced in **frontend architecture**, **API integrations** and **real-time features with WebSockets**. Focused on **performance, maintainable UI systems and shipping production apps used by real customers**.',
  experience: [
    {
      id: 'exp-1',
      role: 'Senior Mobile Engineer',
      company: 'Northwind Labs',
      start: '03/2024',
      end: 'Present',
      location: 'Springfield, USA',
      bullets: [
        'Designed and delivered high-performance mobile apps with React Native, Expo and TypeScript.',
        'Built multi-step onboarding and checkout flows with validation, state persistence and offline support.',
        'Integrated payments (Stripe) and SMS verification, keeping transactions reliable and secure.',
        'Built a resilient API layer with caching, retries and token-based authentication.',
        'Improved startup time and code quality through reusable components and clean architecture.',
      ],
    },
    {
      id: 'exp-2',
      role: 'Software Engineer',
      company: 'Brightline Apps',
      start: '01/2020',
      end: '02/2024',
      location: 'Remote',
      bullets: [
        'Built React/Next.js web apps backed by Node.js/NestJS services, improving performance and maintainability.',
        'Led frontend work across web and mobile and designed APIs together with the backend team.',
        'Developed React Native apps with Firebase, REST APIs and real-time chat.',
        'Created interactive canvas editors with Three.js, Fabric.js and SVG.',
      ],
    },
    {
      id: 'exp-3',
      role: 'Front-End Developer & Mentor',
      company: 'Pixel Forge Academy',
      start: '06/2018',
      end: '12/2019',
      location: 'Springfield, USA',
      bullets: [
        'Built responsive, production-ready web applications with React and modern JavaScript.',
        'Developed reusable UI components with a focus on performance and accessibility.',
        'Ensured cross-browser compatibility and a consistent experience across devices.',
        'Mentored junior developers on React, JavaScript and frontend best practices.',
      ],
    },
  ],
  projects: [
    {
      id: 'proj-1',
      name: 'TicketHive – Event & Ticketing Mobile App',
      start: '2022',
      end: '2023',
      location: 'Remote',
      description:
        'Built a **React Native (TypeScript) event platform** with **REST APIs (RTK Query)**, **real-time chat**, **push notifications (Firebase)**, **deep linking** and **Sentry monitoring**, including **ticket resale, raffles and referrals**.',
    },
    {
      id: 'proj-2',
      name: 'Closet – Wardrobe & Outfit Tracker',
      start: '2024',
      end: '2025',
      location: 'Remote',
      description:
        'Built a **React Native app** for managing a wardrobe and logging daily outfits, with **iOS Share Extension product import**, **deep linking** and state management using **React Query and Zustand**.',
    },
  ],
  skills: [
    'JavaScript/TypeScript', 'React.js', 'Next.js', 'Vue.js', 'React Native', 'Expo',
    'Node.js/NestJS/Express.js', 'REST APIs', 'GraphQL', 'PostgreSQL', 'MongoDB', 'Prisma',
    'Firebase', 'Socket.IO', 'Redux Toolkit', 'React Query', 'Zustand', 'Tailwind CSS',
    'CSS Modules', 'Vite', 'Webpack', 'Jest', 'React Testing Library', 'Storybook',
    'Three.js/WebGL/Canvas API', 'D3.js',
  ],
  sections: [],
  achievements: [
    {
      id: 'ach-1',
      title: 'Shipped Production Mobile Apps',
      description:
        'Delivered **React Native apps used by real customers**, including event, booking and social apps.',
    },
    {
      id: 'ach-2',
      title: 'Real-Time Systems',
      description: 'Built **live messaging and notification systems with WebSockets and Socket.IO**.',
    },
    {
      id: 'ach-3',
      title: 'Scalable Frontend Architecture',
      description:
        'Designed **maintainable frontend systems and state management** with **Redux Toolkit, React Query and Zustand**.',
    },
  ],
}
