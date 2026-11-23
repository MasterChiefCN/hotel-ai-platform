export const agentStarterIconPaths = {
  flame:
    'M12 2c1 4-1 6-3 8-1-1-2-2-2-4-2 3-3 5-3 8a8 8 0 0 0 16 0c0-4-2-8-8-12ZM8 17c0-2 2-3 4-5 2 2 4 3 4 5a4 4 0 0 1-8 0Z',
  sparkle:
    'M12 2c1.3 6.1 3.9 8.7 10 10-6.1 1.3-8.7 3.9-10 10C10.7 15.9 8.1 13.3 2 12c6.1-1.3 8.7-3.9 10-10Z',
  square: 'M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Z',
  globe: 'M3 12h18M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 0c5 5 5 13 0 18-5-5-5-13 0-18Z',
  card: 'M3 8h18M7 16h4M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  bulb: 'M9 18h6m-5 3h4M8 14a7 7 0 1 1 8 0c-1 1-1 2-1 2H9s0-1-1-2Z',
  edit: 'm4 16-1 5 5-1L21 7l-5-5L4 16Zm10-12 5 5',
  image: 'M3 3h18v18H3zM3 17l6-7 12 11M17 7h.01',
  video:
    'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm5 4.5 5.5 3.5-5.5 3.5v-7Z',
  bookOpen: 'M12 6c-2.5-2-6-2.5-9-1v14c3-1.5 6.5-1 9 1 2.5-2 6-2.5 9-1V5c-3-1.5-6.5-1-9 1Zm0 0v14',
  microphone:
    'M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3Zm-6 8a6 6 0 0 0 12 0m-6 6v4m-3 0h6',
  speaker: 'M4 9h4l9-5v16l-9-5H4V9Zm4 6 2 6h3l-2-5M21 8a8 8 0 0 1 0 8',
  users:
    'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.87M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8M16 3a4 4 0 0 1 0 8',
  poster: 'M5 3h14v18H5zM8 6h8v6H8zM8 15h8m-8 3h5',
  document:
    'M8 8h8M8 12h8M8 16h5M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z',
} as const;

export type AgentStarterIcon = keyof typeof agentStarterIconPaths;

export const agentStarterIconNames = Object.keys(agentStarterIconPaths) as AgentStarterIcon[];

export const agentStarterIconLabels: Record<AgentStarterIcon, string> = {
  flame: '火苗',
  sparkle: '四角星',
  square: '方形',
  globe: '地球',
  card: '卡片',
  grid: '四宫格',
  bulb: '灯泡',
  edit: '铅笔',
  image: '图片',
  video: '播放框',
  bookOpen: '笔记本',
  microphone: '麦克风',
  speaker: '喇叭',
  users: '群组',
  poster: '海报',
  document: '文档',
};
