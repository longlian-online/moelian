import * as dao from '#server/repository/work-search';

export const suggestForWeb = async (key: string) => dao.suggestForWeb(key);

export const searchRecommendationsForWeb = async () => dao.searchRecommendationsForWeb();
