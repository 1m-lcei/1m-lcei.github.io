import { z } from "astro/zod";

export const workCategories = [
  "ツール",
  "ゲーム",
  "ライブラリ",
  "記事",
  "診断",
] as const;

export type WorkTag =
  | (typeof workCategories)[number]
  | "CLI"
  | "画像"
  | "C♯"
  | "戦術対抗戦"
  | "ブルーアーカイブ"
  | "ダメージ計算";

export interface PublicationSource {
  url: string;
  precision: "second" | "millisecond";
  basis:
    | "pages-success"
    | "pages-deploy-completed"
    | "github-first-public-push"
    | "zenn-published"
    | "gist-created-user-approved";
}

export interface Work {
  id: string;
  name: string;
  description: string;
  note?: string;
  recommended?: boolean;
  publishedAt: string | null;
  publicationSource: PublicationSource | null;
  tags: WorkTag[];
  href: string;
  icon: string;
  preview: {
    png: string;
    avif: string;
    width: number;
    height: number;
    alt: string;
    crop: { x: number; y: number; width: number; height: number };
  };
  tone: "blue" | "green" | "rose" | "amber";
}

export const works: Work[] = [
  {
    id: "boring-avatars-sharp",
    publishedAt: "2026-10-10T01:20:16Z",
    publicationSource: {
      url: "https://api.github.com/repos/1m-lcei/BoringAvatarsSharp/deployments/6974312039/statuses",
      precision: "second",
      basis: "pages-success",
    },
    name: "BoringAvatarsSharp",
    description:
      "boring-avatars を基にした、SVGアバター生成C#ライブラリです（完全移植ではありません）。リンク先はギャラリーサイトです。",
    tags: ["ライブラリ", "C♯", "画像"],
    href: "https://1m-lcei.github.io/BoringAvatarsSharp/sandbox/output/",
    icon: "tools/boring-avatars-sharp.svg",
    preview: {
      png: "tools/screenshots/boring-avatars-sharp.png",
      avif: "tools/screenshots/boring-avatars-sharp.avif",
      width: 636,
      height: 700,
      alt: "Marble・Beam・PixelのSVGアバターが、それぞれ3列並ぶギャラリー画面",
      crop: { x: 0, y: 50, width: 636, height: 318 },
    },
    tone: "rose",
  },
  {
    id: "kuto-measure",
    recommended: true,
    publishedAt: "2026-09-26T11:06:47Z",
    publicationSource: {
      url: "https://api.github.com/repos/1m-lcei/kuto-measure/deployments/6678046805/statuses",
      precision: "second",
      basis: "pages-success",
    },
    name: "（主に）対抗戦のマップけーそくツール",
    description: "（主に）戦術対抗戦の対戦中画像を下敷きに、距離を測ります。",
    note: "（確認：S11、S12）",
    tags: ["ツール", "ブルーアーカイブ", "戦術対抗戦"],
    href: "https://1m-lcei.github.io/kuto-measure/",
    icon: "tools/kuto-measure.svg",
    preview: {
      png: "tools/screenshots/kuto-measure.png",
      avif: "tools/screenshots/kuto-measure.avif",
      width: 1390,
      height: 873,
      alt: "戦闘画像に重ねたピンクの基準円、ピンと水色の距離線の拡大画面",
      crop: { x: 170, y: 260, width: 670, height: 335 },
    },
    tone: "blue",
  },
  {
    id: "image-rect-picker",
    publishedAt: "2026-09-23T15:05:57Z",
    publicationSource: {
      url: "https://api.github.com/repos/1m-lcei/image-rect-picker/deployments/6617276739/statuses",
      precision: "second",
      basis: "pages-success",
    },
    name: "画像領域ピッカー",
    description:
      "画像を下敷きに矩形領域を指定し、設定された書式でピクセル座標をコピーします。",
    tags: ["ツール", "画像"],
    href: "https://1m-lcei.github.io/image-rect-picker/",
    icon: "tools/image-rect-picker.svg",
    preview: {
      png: "tools/screenshots/image-rect-picker.png",
      avif: "tools/screenshots/image-rect-picker.avif",
      width: 1105,
      height: 895,
      alt: "顔アイコンの並びを青い矩形で選択し、上下の調整ハンドルを表示した拡大画面",
      crop: { x: 25, y: 350, width: 760, height: 380 },
    },
    tone: "green",
  },
  {
    id: "kuto-ladder",
    recommended: true,
    publishedAt: "2025-10-02T11:26:07Z",
    publicationSource: {
      url: "https://github.com/1m-lcei/kuto-ladder/actions/runs/18191601970/job/51787718394",
      precision: "second",
      basis: "pages-deploy-completed",
    },
    name: "戦術対抗戦経路ツール",
    description: "戦術対抗戦順位の効率的経路を、開始順位を入力して表示します。",
    tags: ["ツール", "ブルーアーカイブ", "戦術対抗戦"],
    href: "https://1m-lcei.github.io/kuto-ladder/",
    icon: "tools/kuto-ladder.svg",
    preview: {
      png: "tools/screenshots/kuto-ladder.png",
      avif: "tools/screenshots/kuto-ladder.avif",
      width: 996,
      height: 911,
      alt: "123位から86位、60位、42位、29位へ進む経路を水色の線と丸で示した画面",
      crop: { x: 250, y: 230, width: 560, height: 315 },
    },
    tone: "amber",
  },
  {
    id: "kuto-nanidasu",
    publishedAt: "2025-10-10T10:39:51Z",
    publicationSource: {
      url: "https://github.com/1m-lcei/kuto-nanidasu/actions/runs/18404077506/job/52439846694",
      precision: "second",
      basis: "pages-deploy-completed",
    },
    name: "何出す超会議",
    description: "戦術対抗戦の「何出す」に答えて、タイプ診断できます。",
    note: "（対象シーズン：S9）",
    tags: ["診断", "ブルーアーカイブ", "戦術対抗戦"],
    href: "https://1m-lcei.github.io/kuto-nanidasu/",
    icon: "tools/kuto-nanidasu.svg",
    preview: {
      png: "tools/screenshots/kuto-nanidasu.png",
      avif: "tools/screenshots/kuto-nanidasu.avif",
      width: 1107,
      height: 897,
      alt: "1問目の敵編成と「何出す？」の問い、ラジオボタンで選択した回答編成の画面",
      crop: { x: 150, y: 0, width: 800, height: 450 },
    },
    tone: "rose",
  },
  {
    id: "blue-archive-damage",
    recommended: true,
    publishedAt: "2025-05-11T19:14:04.139+09:00",
    publicationSource: {
      url: "https://zenn.dev/1m_lcei/books/b380b976c908d9",
      precision: "millisecond",
      basis: "zenn-published",
    },
    name: "ブルーアーカイブ ダメージ計算の仕組み",
    description:
      "ダメージ計算の仕組みを、実際の検証を紹介しつつ整理した本形式の解説です。",
    note: "（申し訳ありませんが、更新は行っていません）",
    tags: ["記事", "ブルーアーカイブ", "ダメージ計算"],
    href: "https://zenn.dev/1m_lcei/books/b380b976c908d9",
    icon: "article-icons.svg#zenn",
    preview: {
      png: "articles/screenshots/blue-archive-damage.png",
      avif: "articles/screenshots/blue-archive-damage.avif",
      width: 500,
      height: 700,
      alt: "淡い多色背景に書名を記した『ブルーアーカイブ ダメージ計算の仕組み』の表紙のタイトル部分",
      crop: { x: 0, y: 360, width: 500, height: 340 },
    },
    tone: "blue",
  },
  {
    id: "kuto-glossary",
    recommended: true,
    // The user approved adopting this official creation time as publication time.
    publishedAt: "2024-11-09T09:33:49Z",
    publicationSource: {
      url: "https://api.github.com/gists/651ba5bca28fe41011424302b476c770",
      precision: "second",
      basis: "gist-created-user-approved",
    },
    name: "戦術対抗戦トーク 用語・概念集",
    description:
      "戦術対抗戦で使われる用語や考え方を、いきいきとした例文とともにまとめています。",
    note: "（申し訳ありませんが、更新は行っていません）",
    tags: ["記事", "ブルーアーカイブ", "戦術対抗戦"],
    href: "https://gist.github.com/1m-lcei/651ba5bca28fe41011424302b476c770",
    icon: "article-icons.svg#gist",
    preview: {
      png: "articles/screenshots/kuto-glossary.png",
      avif: "articles/screenshots/kuto-glossary.avif",
      width: 800,
      height: 418,
      alt: "戦術対抗戦の用語を背景に、疑問符を浮かべたキャラクターを描いた用語集のキャッチ画像",
      crop: { x: 0, y: 0, width: 800, height: 418 },
    },
    tone: "green",
  },
  {
    id: "schale-im-runner",
    publishedAt: "2026-11-29T10:16:07Z",
    publicationSource: {
      url: "https://api.github.com/repos/1m-lcei/SchaleImRunner/activity?activity_type=branch_creation&ref=refs%2Fheads%2Fmain",
      precision: "second",
      basis: "github-first-public-push",
    },
    name: "SchaleImRunner",
    description:
      "備品在庫管理総決算（宝探しミニゲーム）の戦略を比較する .NET CLI プロジェクトです。",
    note: "（「確定オープン」には対応していません。）",
    tags: ["ツール", "CLI", "ブルーアーカイブ", "C♯"],
    href: "https://github.com/1m-lcei/SchaleImRunner",
    icon: "tools/schale-im-runner.svg",
    preview: {
      png: "tools/screenshots/schale-im-runner.png",
      avif: "tools/screenshots/schale-im-runner.avif",
      width: 1002,
      height: 457,
      alt: "PS09の戦略ごとに、全備品の回収に必要な平均開封回数を比較した検証結果表の一部",
      crop: { x: 16, y: 117, width: 390, height: 197 },
    },
    tone: "amber",
  },
  {
    id: "perokessan",
    publishedAt: "2026-11-29T13:25:47Z",
    publicationSource: {
      url: "https://api.github.com/repos/1m-lcei/ba-schale-im-bmf-pve/deployments/8145714126/statuses",
      precision: "second",
      basis: "pages-success",
    },
    name: "ペロ決算 次の一手＆CPU対戦",
    description:
      "備品在庫管理総決算（宝探しミニゲーム）の、次の一手ツール 及び CPU対戦ゲームです。（2026年11月末現在に主要周回に出現している、面積2を含むパターンのみ選べます）",
    note: "（「確定オープン」には対応していません。）",
    tags: ["ツール", "ゲーム", "ブルーアーカイブ"],
    href: "https://1m-lcei.github.io/ba-schale-im-bmf-pve/",
    icon: "tools/perokessan.svg",
    preview: {
      png: "tools/screenshots/perokessan.png",
      avif: "tools/screenshots/perokessan.avif",
      width: 860,
      height: 800,
      alt: "対戦相手のペロ帝と、備品が見つかった盤面が並ぶ対戦中の画面",
      crop: { x: 195, y: 168, width: 654, height: 327 },
    },
    tone: "blue",
  },
];

const publicationInstant = z.iso.datetime({ offset: true });

/** Unknown dates stay last; equal instants retain the supplied order. */
export function sortWorksByPublishedAt<
  T extends { publishedAt: string | null },
>(items: readonly T[]): T[] {
  return items
    .map((work, index) => {
      const value = work.publishedAt;
      if (value === null) return { work, index, timestamp: null };
      const timestamp = Date.parse(value);
      if (
        !publicationInstant.safeParse(value).success ||
        !Number.isFinite(timestamp)
      ) {
        throw new TypeError(`Invalid work publication timestamp: ${value}`);
      }
      return { work, index, timestamp };
    })
    .sort((left, right) => {
      if (left.timestamp === null) {
        return right.timestamp === null ? left.index - right.index : 1;
      }
      if (right.timestamp === null) return -1;
      return right.timestamp - left.timestamp || left.index - right.index;
    })
    .map(({ work }) => work);
}

/** Recommended works lead; each group retains newest-first publication order. */
export function sortRecommendedWorks<
  T extends {
    publishedAt: string | null;
    recommended?: boolean;
  },
>(items: readonly T[]): T[] {
  const newest = sortWorksByPublishedAt(items);
  return [
    ...newest.filter((work) => work.recommended),
    ...newest.filter((work) => !work.recommended),
  ];
}
