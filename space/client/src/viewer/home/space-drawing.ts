// @ts-nocheck
import type { DrawingRound, DrawingTask, FinishedTurn, HintStep, RoomDrawing, RoundPicture, Verdict } from "./drawing/contract";
import { withinRequestLimit } from "./reply-watch";

type TaskAnswer = Promise<{ task: DrawingTask }>;
type RoundAnswer = Promise<{ round: DrawingRound }>;

export interface SpaceDrawingActions {
  drawingAskGuess(args: Parameters<RoomDrawing["askGuess"]>[0]): TaskAnswer;
  drawingAskPictures(args: Parameters<RoomDrawing["askPictures"]>[0]): TaskAnswer;
  drawingAskAgain(args: { taskId: string; attempt: number }): TaskAnswer;
  drawingTask(args: { taskId: string }): TaskAnswer;
  drawingAnswer(args: { taskId: string; text: string }): Promise<Verdict>;
  drawingHint(args: { taskId: string; step: HintStep }): Promise<{ letters: string }>;
  drawingFinishRound(args: FinishedTurn): RoundAnswer;
  drawingAcceptGuess(args: { roundId: string; index: number }): RoundAnswer;
  drawingCancel(args: { taskIds: string[] }): Promise<{ ok: boolean }>;
  drawingRounds(args: Record<string, never>): Promise<{ rounds: DrawingRound[] }>;
  drawingRoundPicture(args: { roundId: string }): Promise<RoundPicture>;
}

export function createSpaceDrawing(actions: SpaceDrawingActions): RoomDrawing {
  const taskOf = async (answer: TaskAnswer): Promise<DrawingTask> => (await answer).task;
  return {
    askGuess: (args) => taskOf(actions.drawingAskGuess(args)),
    askPictures: (args) => taskOf(actions.drawingAskPictures(args)),
    askAgain: (args) => taskOf(actions.drawingAskAgain(args)),
    read: (taskId) => taskOf(withinRequestLimit(actions.drawingTask({ taskId }))),
    answer: (taskId, text) => withinRequestLimit(actions.drawingAnswer({ taskId, text })),
    letters: async (taskId, step) => (await withinRequestLimit(actions.drawingHint({ taskId, step }))).letters,
    finish: async (turn) => (await withinRequestLimit(actions.drawingFinishRound(turn))).round,
    accept: async (roundId, index) => (await withinRequestLimit(actions.drawingAcceptGuess({ roundId, index }))).round,
    cancel: async (taskIds) => void (await actions.drawingCancel({ taskIds })),
    rounds: async () => (await withinRequestLimit(actions.drawingRounds({}))).rounds,
    picture: (roundId) => withinRequestLimit(actions.drawingRoundPicture({ roundId })),
  };
}
