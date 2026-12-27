// @ts-nocheck
export interface FaceFocus {
  faceX: number;
  faceY: number;
  width: number;
}

const FACE_WIDTH = 40;
const COMMON_FACE = [49.8, 2.5] as const;

const FACES: Readonly<Record<string, readonly [faceX: number, faceY: number, width?: number]>> = {
  "campus-emi": [50, 2.5],
  "campus-emiko": [50, 8],
  "campus-mimi": [52.5, 14],
  "campus-miyu": [50.1, 4],
  "campus-morikawa": [50, 6.4],
  "campus-nana": [50.2, 6.7],
  "harbor-muse": [49.8, 3],
  "harbor-suan": [50.4, 3.1],
  "knight-elowen": [48.1, 2.7],
  "knight-kestra": [49.9, 1.5],
  "knight-liora": [49.5, 8, 34],
  "knight-rell": [40.5, 3.7],
  "maid-margot": [49.6, 4.1],
  "muse-maid": [49.6, 1.9],
  "poison-araki-sara": [50.2, 2.8],
  "poison-arisawa": [48.8, 2.4],
  "poison-asai-ryo": [49.2, 2.6],
  "poison-ayase-mizuki": [49, 2.5],
  "poison-fujiwara-so": [50, 2.3],
  "poison-fukuda-ibuki": [49.6, 2.5],
  "poison-gondo": [49.9, 1.5],
  "poison-hasegawa-nagi": [50.4, 1.4],
  "poison-ishii-minato": [49.8, 1.7],
  "poison-ishii-minato-girl": [49.1, 1.6],
  "poison-kasu": [47.8, 2.4],
  "poison-kimura-hotaru": [49.9, 3.4],
  "poison-kirishima-takumi": [50.2, 1.1],
  "poison-kishimoto": [49, 2.2],
  "poison-kono-haruka": [49.5, 2.3],
  "poison-kono-haruka-hairpin": [48.6, 2.9],
  "poison-kurien": [50.7, 3.4],
  "poison-kuroki-ao": [50, 0.9],
  "poison-maeda-ren": [49.8, 2.5],
  "poison-maruyama-toru": [49.6, 3],
  "poison-matsumoto-yuya": [49.9, 3.3],
  "poison-miyake-yui": [49.3, 2.9],
  "poison-miyashita-serina": [50.3, 2.7],
  "poison-nagase-kirihito": [49.7, 2.1],
  "poison-nakajima-haruka": [48.6, 2.9],
  "poison-nishimura-yuzuki": [49.2, 2.5],
  "poison-noguchi-hina": [49.8, 1.4],
  "poison-onodera": [49.9, 3.3],
  "poison-osawa-ritsu": [49.7, 2.1],
  "poison-otori": [50.2, 2.2],
  "poison-saito-akira": [49.7, 1.4],
  "poison-saito-akira-boy": [49.9, 2],
  "poison-sakamoto-wataru": [49.3, 2.1],
  "poison-sakurai": [46.6, 3.3],
  "poison-sano": [50.2, 2.2],
  "poison-sawamura": [49.4, 2.7],
  "poison-shiiba": [49, 4.5],
  "poison-tamura-soma": [50.1, 2.2],
  "poison-tatebayashi": [50.1, 4],
  "poison-tsuchiya-shu": [49.8, 0.8],
  "poison-tsurugi": [49.9, 2.9],
  "poison-uehara-chihiro": [50, 1.3],
  "poison-yaginuma-rin": [49.3, 1.9],
};

const EXPRESSION_SUFFIX = /-(?:normal|smile|laugh|angry|sad|surprised|shy|nervous|relieved|tsun|wink|sleep)(?:-[a-z0-9-]+)?$/;

export function faceFocusOf(portraitId: string | null): FaceFocus {
  const person = portraitId?.replace(EXPRESSION_SUFFIX, "") ?? "";
  const [faceX, faceY, width = FACE_WIDTH] = Object.hasOwn(FACES, person) ? FACES[person]! : COMMON_FACE;
  return { faceX, faceY, width };
}
