export interface FriendLink {
  id: string;
  name: string;
  url: string;
  description?: string;
}

export const friendLinks: ReadonlyArray<FriendLink> = [
  {
    id: 'yuripond',
    name: 'YuriPond 游粼池',
    url: 'https://yuripond.com/',
    description: '百合游戏信息聚合数据库',
  },
];
