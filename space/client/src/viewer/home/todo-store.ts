// @ts-nocheck
import { onStorageHydrated, readStored, writeStored } from "./storage";
import { addTodo, parseTodos, removeTodo, setTodoDone, type Todo } from "./todo-list";

const STORAGE_KEY = "muse.home.todos";

export class TodoStore {
  private todos = parseTodos(readStored(STORAGE_KEY));
  private readonly listeners = new Set<(todos: readonly Todo[], completed: boolean) => void>();

  constructor() {
    window.addEventListener("storage", (event) => {
      if (event.key !== null && event.key !== STORAGE_KEY) return;
      this.reload();
    });
    onStorageHydrated(() => this.reload());
  }

  reload(): void {
    this.todos = parseTodos(readStored(STORAGE_KEY));
    this.publish(false);
  }

  subscribe(listener: (todos: readonly Todo[], completed: boolean) => void): void {
    this.listeners.add(listener);
    listener(this.todos, false);
  }

  add(text: string): void {
    this.update(addTodo(this.todos, crypto.randomUUID(), text));
  }

  remove(id: string): void {
    this.update(removeTodo(this.todos, id));
  }

  setDone(id: string, done: boolean): void {
    this.update(setTodoDone(this.todos, id, done), done);
  }

  private update(todos: Todo[], completed = false): void {
    writeStored(STORAGE_KEY, todos);
    this.todos = todos;
    this.publish(completed);
  }

  private publish(completed: boolean): void {
    for (const listener of this.listeners) listener(this.todos, completed);
  }
}

export const homeTodos = new TodoStore();
