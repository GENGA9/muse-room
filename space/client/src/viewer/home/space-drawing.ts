// @ts-nocheck
import type { DrawingRound, DrawingTask, FinishedTurn, GuessRoute, Picture, RoomDrawing, RoundPicture } from "./drawing/contract";
import { withinRequestLimit } from "./reply-watch";

type TaskAnswer = Promise<{ task: DrawingTask }>;
type RoundAnswer = Promise<{ round: DrawingRound }>;

export interface SpaceDrawingActions {
  drawingAskGuess(args: { taskId: string; roundId: string; sequence: number; route?: GuessRoute; mime: Picture["mime"]; picture: string }): TaskAnswer;
  drawingAskPictures(args: { taskId: string; roundId: string; count: number }): TaskAnswer;
  drawingAskAgain(args: { taskId: string; attempt: number }): TaskAnswer;
  drawingTask(args: { taskId: string }): TaskAnswer;
  drawingAnswer(args: { taskId: string; text: string }): Promise<{ correct: boolean }>;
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
    answer: async (taskId, text) => (await withinRequestLimit(actions.drawingAnswer({ taskId, text }))).correct,
    finish: async (turn) => (await withinRequestLimit(actions.drawingFinishRound(turn))).round,
    accept: async (roundId, index) => (await withinRequestLimit(actions.drawingAcceptGuess({ roundId, index }))).round,
    cancel: async (taskIds) => void (await actions.drawingCancel({ taskIds })),
    rounds: async () => (await withinRequestLimit(actions.drawingRounds({}))).rounds,
    picture: (roundId) => withinRequestLimit(actions.drawingRoundPicture({ roundId })),
  };
}
