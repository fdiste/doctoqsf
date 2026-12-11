# Writing surveys in Word for doctoqsf

doctoqsf reads ordinary Word survey drafts. It recognizes numbered questions,
lettered choices, tables and notes like `[if yes]` without any special
markup. When you are drafting a **new** survey, though, the format below
removes all guesswork: every block, variable name, recode value and piece of
logic ends up in Qualtrics exactly as written.

Start from **`templates/Survey_Template.docx`**, which already follows these
rules and uses Word's built-in multi-level numbering.

---

## 1. The basic layout

| In Word | Becomes in Qualtrics |
|---|---|
| **Title** style (first line) | Survey name |
| **Heading 1** (or a short **bold** line on its own) | A new **block** with that name |
| Plain paragraph(s) | A **Descriptive Text** question |
| *Italic* paragraph directly under a question | Instructions, added under the question text |
| Numbered item: `1.` `2.` … | A **question** |
| Lettered / bulleted item under it: `a.` `b.` … | **Answer choices** |
| Item indented one more level under a choice: `i.` | A **follow-up question** shown only when that choice is picked |
| A table under a question (scale across the top, statements down the left) | A **matrix** question |
| `[Page break]` on its own line | A page break |
| `[Note: …]` | Ignored (kept as a note in the review) |

```
Survey Title                                ← Title style

Introduction                                ← Heading 1  → block "Introduction"
Thank you for taking this survey…           ← plain text → Descriptive Text

Background                                  ← Heading 1  → block "Background"
1. Which degree program are you in?         ← question
   a. BSW                                   ← choices
   b. MSW
2. What is the format of your program? Select all that apply.
   a. In person
   b. Online
   c. Other: ____                           ← "Other: ____" gets a text box
   d. None of the above                     ← exclusive in multi-select questions
```

Word's automatic numbering (Home ▸ Multilevel List) and typed numbers (`7.`
or `7)`) both work. Press **Tab** on a numbered line to turn it into a
lettered choice.

## 2. Markers

Markers go anywhere on a question or choice line. They are removed from the
text that respondents see.

### Variable names — `{Name}`

```
4. {DegreeProgram} Which degree program are you currently enrolled in?
5. {Format} What is the format of your program? Select all that apply.
   a. In person                     ← named Format_InPerson automatically
   b. Online {Format_Remote}        ← a name you write is kept exactly as written
```

* Use letters, numbers and `_`; start with a letter. No spaces.
* **At most 20 characters** (Qualtrics' limit). Longer names, including ones
  written in the document, are shortened automatically and the summary says so.
* **Multi-select choices** are named *question stem* + `_` + *choice*, e.g.
  `Format_InPerson`, `Format_Online`, `Race_White`. The stem is the first
  whole words of the question name, up to 10 characters, so the choice part
  has room within the 20-character limit. If you rename the
  question in the app, its choices follow the new stem.
* On a matrix row (first column of the table) `{Name}` names that row's
  variable: `Risk factors {KNOWRisk}`.
* With no `{Name}`, the converter makes one up:
  1. If the same question appears in a past survey, it reuses that survey's name.
  2. Otherwise it removes framing phrases ("In the past 12 months,", "On
     average,", "Please rate … the following statement:").
  3. It then keeps the two most meaningful words: topic words such as
     *telehealth*, *salary* or *caseload* rank above generic nouns such as
     *agency* or *staff*, which rank above framing verbs such as *complete*,
     *provide* or *prevent*. For example, *What is the typical starting
     salary range…* → `StartingSalary`, and *What is your age?* → `Age`.
  4. If two questions get the same name, the word that tells them apart is
     added (`BarriersAccessingInvestigative`, `BarriersAccessingExpert`).
* You can rename any question or item variable in the app before downloading.

### Recode values — `[=n]`

```
   a. Strongly agree [=5]
   b. Agree [=4]
   …
   f. Not applicable [=99]
```

You can also write `Strongly agree (5)` if **every** choice has a number.
With no recodes:

* Yes / No questions get Yes = 1, No = 0, and other choices 2, 3, …
* Consent questions get agree = 1, do not agree = 0.
* Scales written "most positive first" (Strongly agree … Strongly disagree)
  are coded so the most positive answer is highest. This can be turned off.
* Everything else is coded 1, 2, 3, … in document order.
* Scales seen in a past .qsf reuse that survey's codes.

### Question type

Usually detected automatically. Add a marker to force it:

| Marker | Question type |
|---|---|
| `[Single]` | Multiple choice, one answer |
| `[Multi]` or "Select all that apply" in the text | Multiple choice, many answers |
| `[Dropdown]` | Drop-down list |
| `[Text]` | Single-line text box |
| `[Essay]` | Multi-line text box |
| `[Number]` | Text box that only accepts numbers |
| `[Zip]` / `[Email]` | Text box with zip-code / email validation |
| `[Form]` | Several labelled text boxes (the choices are the labels) |
| `[Matrix]` | Matrix (needs a table) |
| `[Constant sum]` or `[Sum to 100]` | Constant sum (choices must add up to the total) |
| `[Descriptive]` | Descriptive text |

Markers combine: `[Form] [Number]` = form fields that only accept numbers.

Questions with no choices become text boxes. They are single-line for
numbers, zip codes, names and email, and essay boxes otherwise.

### Response requirements

`[Required]` forces a response, and `[Request response]` asks for one but
allows skipping. The default for all other questions is set in the app.

### Display logic — `[If …]`

Reference an earlier question by its **number in the document** or by its
**variable name**, then give the answer text (or recode value):

```
3. [If Q2 = BSW] Do you plan to pursue an MSW?
5. [If DegreeProgram = MSW, Other] …            ← either answer (OR)
7. [If Q4 != None of the above] …               ← "is not"
9. [If Q2 = BSW and Q6 = Yes] …                 ← both conditions (AND)
   d. Cost constraints [If Q1 = MAC attorney]   ← logic on a single choice
```

Answer text can be a shortened form of the choice ("BSW" matches
"Bachelor of Social Work (BSW)").

Informal notes like `[if yes]`, `[IF No or Partially to previous Q]`,
`[for staff attorneys ONLY]` and `[Title IV-E only]` also work. The converter
finds the matching answer in an earlier question and flags it as
**"please verify"** in the review.

A page break is inserted automatically wherever a question depends on a
question on the same page, so the logic works in Qualtrics.

### Skips and screen-outs

```
25. Did you shop at the food pantry this year?
    a. Yes
    b. No [Skip to Q28]                         ← or: "No — skip to question 28"
```

The questions between 25 and 28 get display logic that hides them for "No".

```
1. Do you agree to participate? [Required]
   a. I agree
   b. I do not agree [End survey]
```

`[End survey]` adds a branch in the Survey Flow that ends the survey when
that answer is chosen. A consent question near the start is detected and
gets this branch automatically.

### Other choice markers

| Marker | Effect |
|---|---|
| `Other: ____`, `Other (please specify)`, `[Specify]` | Adds a text box to the choice |
| `[Exclusive]` | Choice can't be combined with others in a multi-select question. *None of the above*, *Prefer not to answer* and *N/A* get this automatically. |
| `[Randomize]` (on the question) | Randomizes choice order and keeps "Other"/"None" at the bottom |

## 3. Matrix tables

Put the question on a numbered line, then a table right under it:

|                                           | Strongly disagree [=1] | Disagree [=2] | Agree [=3] | Strongly agree [=4] |
|-------------------------------------------|---|---|---|---|
| I feel prepared for practice {PREPReady}  |   |   |   |   |
| My program is high quality {PREPQuality}  |   |   |   |   |

* First row is the scale, and the first cell stays empty.
* Each later row is one statement. Leave the other cells empty.
* A table with a single scale column (e.g. "# of hours") becomes a **form**
  with one text box per row.
* The two-column "Survey Item | Response Options" layout also works. In that
  layout, a blank Response Options cell means "same options as the row
  above", and rows sharing a scale become one matrix.

## 4. What the review screen shows

After you drop a document into the app, every question is listed with its
type, variable name, recode values and logic. Items the converter had to
guess are marked **please verify**, and anything it couldn't handle (for
example a "select all" question with no choices listed) is shown as a
warning. Fix those in the app or in the document before downloading the
.qsf.
