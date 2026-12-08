# Saba1

## Export Firestore to Excel

From CMD in this folder, run `export-firestore.cmd`. It defaults to Firebase project
`saba-613a2`; for another project, run `export-firestore.cmd YOUR_PROJECT_ID`.
If Google application credentials are not set up yet, run
`gcloud auth application-default login` first. Run `npm install` if dependencies
are missing. The output is written to `exports/` and is ignored by Git.

All root collections and nested subcollections are read. Each collection path
type gets its own worksheet, with one document per row. The `__index` sheet
maps worksheet names to collection paths; `*` stands for a parent document ID.
The console first counts each collection, then reads it in pages of 250
documents. It shows documents read, percentage, IDs checked, and elapsed time
after every page (plus a heartbeat every five seconds while waiting). Dates
retain their source value and get an adjacent UTC column. This command only
reads Firestore; it does not modify or delete data.
Reading all documents can incur Firestore read charges. If the data exceeds an
Excel row, column, or cell limit, the command stops instead of saving a partial
workbook.

This project was generated using [Angular CLI](https://github.com/angular/angular-cli) version 19.2.5.

## Development server

To start a local development server, run:

```bash
ng serve
```

Once the server is running, open your browser and navigate to `http://localhost:4200/`. The application will automatically reload whenever you modify any of the source files.

## Code scaffolding

Angular CLI includes powerful code scaffolding tools. To generate a new component, run:

```bash
ng generate component component-name
```

For a complete list of available schematics (such as `components`, `directives`, or `pipes`), run:

```bash
ng generate --help
```

## Building

To build the project run:

```bash
ng build
```

This will compile your project and store the build artifacts in the `dist/` directory. By default, the production build optimizes your application for performance and speed.

### Vercel deployment

When deploying the browser build as a single-page application, set the Vercel output directory to `dist/saba1/browser`. The repository's `vercel.json` sends application routes such as `/branch` and `/branch/surveys` to the generated `index.csr.html` file. Angular produces this filename because this project uses server output mode.

## Running unit tests

To execute unit tests with the [Karma](https://karma-runner.github.io) test runner, use the following command:

```bash
ng test
```

## Running end-to-end tests

For end-to-end (e2e) testing, run:

```bash
ng e2e
```

Angular CLI does not come with an end-to-end testing framework by default. You can choose one that suits your needs.

## Additional Resources

For more information on using the Angular CLI, including detailed command references, visit the [Angular CLI Overview and Command Reference](https://angular.dev/tools/cli) page.
