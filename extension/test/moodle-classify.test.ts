import { describe, expect, it } from 'vitest';
import { classify } from '../src/moodle/parse';

describe('moodle classify (visible-page importer)', () => {
  it('keeps sheets, assignments and quizzes as before', () => {
    expect(classify('resource', 'Problem Sheet 3')).toBe('sheet');
    expect(classify('resource', 'Exercises 4')).toBe('sheet');
    expect(classify('resource', 'PS5')).toBe('sheet');
    expect(classify('assign', 'Assignment 2 submission')).toBe('assignment');
    expect(classify('quiz', 'Week 4 quiz')).toBe('quiz');
    expect(classify('resource', 'Lecture notes week 1')).toBe('resource');
  });
  it('never imports solutions or a number-less folder as a sheet', () => {
    expect(classify('resource', 'Problem Sheet 3 solutions')).toBe('resource');
    expect(classify('resource', 'Solutions to Exercise Sheet 2')).toBe('resource');
    expect(classify('folder', 'Problem sheets')).toBe('resource');
    expect(classify('folder', 'Problem Sheet 6')).toBe('sheet');
  });
});
