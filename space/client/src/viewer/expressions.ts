// @ts-nocheck
export const EXPRESSION_NAMES = ["normal", "smile", "laugh", "angry", "sad", "surprised", "shy", "nervous", "relieved", "tsun", "wink", "sleep"] as const;
export type ExpressionName = (typeof EXPRESSION_NAMES)[number];
