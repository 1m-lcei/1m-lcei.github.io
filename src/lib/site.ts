export const siteName = "kei（けー）のピンボード";
export const brandName = "@1m_lcei";
export const siteDescription = "出したもの置き場。";

export function localHref(path = ""): string {
  const base = import.meta.env.BASE_URL.replace(/\/?$/, "/");
  return `${base}${path.replace(/^\/+/, "")}`;
}

export function articleHref(id: string): string {
  return localHref(
    `articles/${id.split("/").map(encodeURIComponent).join("/")}/`,
  );
}
