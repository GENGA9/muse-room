// @ts-nocheck
const LONGEST_RUN = 2;

export class ClipRotation {
  private last: string | null = null;
  private run = 0;

  constructor(private readonly random: () => number = Math.random) {}

  next(files: readonly string[]): string {
    const file = this.choose(files);
    this.run = file === this.last ? this.run + 1 : 1;
    this.last = file;
    return file;
  }

  private choose(files: readonly string[]): string {
    if (this.last === null) return files[0];
    const others = files.filter((file) => file !== this.last);
    const choices = this.run >= LONGEST_RUN && others.length > 0 ? others : files;
    return choices[Math.floor(this.random() * choices.length)];
  }
}
