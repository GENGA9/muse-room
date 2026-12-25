// @ts-nocheck
import { isRecord } from "./storage";

export interface Todo {
  id: string;
  text: string;
  done: boolean;
}

export const TODO_TEXT_LIMIT = 200;

export function addTodo(todos: Todo[], id: string, text: string): Todo[] {
  const trimmed = text.trim().slice(0, TODO_TEXT_LIMIT);
  return trimmed ? [...todos, { id, text: trimmed, done: false }] : todos;
}

export function setTodoDone(todos: Todo[], id: string, done: boolean): Todo[] {
  return todos.map((todo) => (todo.id === id ? { ...todo, done } : todo));
}

export function removeTodo(todos: Todo[], id: string): Todo[] {
  return todos.filter((todo) => todo.id !== id);
}

export function remainingCount(todos: readonly Todo[]): number {
  return todos.filter(({ done }) => !done).length;
}

export function parseTodos(stored: unknown): Todo[] {
  if (!Array.isArray(stored)) return [];
  return stored.filter(
    (value): value is Todo =>
      isRecord(value) && typeof value.id === "string" && typeof value.text === "string" && typeof value.done === "boolean",
  );
}
