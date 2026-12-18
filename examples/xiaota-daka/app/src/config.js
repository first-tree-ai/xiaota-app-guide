// 表名前缀：本应用有自己独立的托管库，前缀只是让表名一眼看出属于小塔🦦打卡。
export const TABLE_PREFIX = 'daka_';
export const t = (name) => `${TABLE_PREFIX}${name}`;
