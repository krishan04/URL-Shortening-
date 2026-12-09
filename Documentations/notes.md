ESLint
ESLint is an open-source, pluggable static analysis linter for JavaScript, JSX, and TypeScript. Created by Nicholas C. Zakas in June 2013, it inspects your source code without running it to catch bugs, enforce coding standards, and maintain style consistency.

What ESLint Does

• Catches bugs early: Identifies syntax mistakes, undefined variables, unused code, and potential runtime errors.
• Enforces coding standards: Keeps code formatting and practices uniform across teams and projects.
• Auto-fixes issues: Automatically corrects many formatting and syntax problems directly from the command line or your text editor.
• Analyzes via AST: Uses an Abstract Syntax Tree (built with Espree) to evaluate code patterns deeply rather than just doing simple regex checks.

Key Features

• Completely pluggable: Every rule is a plugin. You can turn rules on or off, set them as warnings or errors, or write/load custom rules.
• Framework and environment support: Works across Node.js, browsers, React, TypeScript, and various server or client environments.
• Editor and CI integration: Connects smoothly into popular code editors (VS Code, etc.) and continuous integration pipelines.


Prettier
Prettier is an opinionated code formatter that enforces a consistent coding style across your entire codebase.

What Prettier Does

• Auto-formats code: Automatically indents code, wraps lines, manages spacing, and formats quotes.
• Ensures consistency: Eliminates debates about code style by enforcing one single, predefined format.
• Supports many languages: Works with JavaScript, TypeScript, CSS, SCSS, JSON, Markdown, and more.
• Integrates with everything: Works in your editor (VS Code, WebStorm), during commit (Git hooks), and in CI/CD pipelines.

Key Features

• Zero configuration required: Prettier works well with its default settings for most projects.
• Works with ESLint: Prettier handles formatting, while ESLint handles code quality and logic checks.
• Lightweight and fast: Formatting code takes very little time and resources.


ESLint vs. Prettier

• ESLint is a linter that finds problematic patterns, logic errors, and bad practices.
• Prettier is a code formatter that automatically rewrites your code layout (indentation, quotes, line breaks).
• Most modern development teams use both tools together.

Prisma ORM
Prisma most commonly refers to Prisma ORM, an open-source, next-generation Object-Relational Mapping (ORM) tool for TypeScript and Node.js.

Key Components of Prisma

• Prisma Client: An auto-generated, type-safe query builder for writing database operations in TypeScript and JavaScript.
• Prisma Migrate: A declarative schema migration tool that safely updates database structures.
• Prisma Studio: A visual graphical user interface (GUI) to view and edit data in your local or connected database.
• Prisma Postgres & Compute: Managed cloud infrastructure and app hosting services provided through the Prisma Developer Platform.