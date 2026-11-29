// ts-alias-loader.mjs を登録する（node --import で使う）
import { register } from "node:module";
register("./ts-alias-loader.mjs", import.meta.url);
