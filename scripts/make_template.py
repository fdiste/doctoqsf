"""Generates templates/Survey_Template.docx — a Word template written in the
recommended doctoqsf format, with real Word multi-level numbering
(1. / a. / i.) so authors can keep typing in the same style.

Run:  python3 scripts/make_template.py
"""
import copy
from docx import Document
from docx.enum.text import WD_COLOR_INDEX
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt, RGBColor, Inches

doc = Document()
styles = doc.styles
styles["Normal"].font.name = "Calibri"
styles["Normal"].font.size = Pt(11)

# ------------------------------------------------------------------ numbering
numbering = doc.part.numbering_part.numbering_definitions._numbering
ABS_ID = 90


def make_abstract():
    absn = OxmlElement("w:abstractNum")
    absn.set(qn("w:abstractNumId"), str(ABS_ID))
    mlt = OxmlElement("w:multiLevelType")
    mlt.set(qn("w:val"), "multilevel")
    absn.append(mlt)
    fmts = [("decimal", "%1."), ("lowerLetter", "%2."), ("lowerRoman", "%3."), ("decimal", "%4.")]
    for ilvl, (fmt, text) in enumerate(fmts):
        lvl = OxmlElement("w:lvl")
        lvl.set(qn("w:ilvl"), str(ilvl))
        for tag, val in (("w:start", "1"), ("w:numFmt", fmt), ("w:lvlText", text), ("w:lvlJc", "left")):
            e = OxmlElement(tag)
            e.set(qn("w:val"), val)
            lvl.append(e)
        ppr = OxmlElement("w:pPr")
        ind = OxmlElement("w:ind")
        ind.set(qn("w:left"), str(360 + 360 * ilvl))
        ind.set(qn("w:hanging"), "360")
        ppr.append(ind)
        lvl.append(ppr)
        absn.append(lvl)
    # abstractNum elements must come before num elements
    first_num = numbering.find(qn("w:num"))
    if first_num is not None:
        first_num.addprevious(absn)
    else:
        numbering.append(absn)


make_abstract()
num = OxmlElement("w:num")
num.set(qn("w:numId"), "90")
an = OxmlElement("w:abstractNumId")
an.set(qn("w:val"), str(ABS_ID))
num.append(an)
numbering.append(num)


def set_num(par, ilvl):
    ppr = par._p.get_or_add_pPr()
    numpr = OxmlElement("w:numPr")
    il = OxmlElement("w:ilvl")
    il.set(qn("w:val"), str(ilvl))
    ni = OxmlElement("w:numId")
    ni.set(qn("w:val"), "90")
    numpr.append(il)
    numpr.append(ni)
    ppr.append(numpr)


# ------------------------------------------------------------------ helpers
def add_runs(par, text):
    """Very small markup: **bold**, *italic*, ==highlight==."""
    import re
    for tok in re.split(r"(\*\*[^*]+\*\*|\*[^*]+\*|==[^=]+==)", text):
        if not tok:
            continue
        if tok.startswith("**"):
            par.add_run(tok[2:-2]).bold = True
        elif tok.startswith("=="):
            r = par.add_run(tok[2:-2])
            r.font.highlight_color = WD_COLOR_INDEX.YELLOW
        elif tok.startswith("*"):
            par.add_run(tok[1:-1]).italic = True
        else:
            par.add_run(tok)
    return par


def para(text="", style=None):
    p = doc.add_paragraph(style=style)
    add_runs(p, text)
    return p


def q(text):
    p = para(text)
    set_num(p, 0)
    p.paragraph_format.space_before = Pt(10)
    return p


def c(text, level=1):
    p = para(text)
    set_num(p, level)
    p.paragraph_format.space_after = Pt(0)
    return p


def help_box(lines):
    """Grey instruction box (a 1-cell table) that the converter ignores? No — kept as
    plain italic notes using [Note: ...] so they never reach the survey."""
    for ln in lines:
        p = para(f"[Note: {ln}]")
        for r in p.runs:
            r.font.color.rgb = RGBColor(0x80, 0x80, 0x80)
            r.font.size = Pt(9)


def matrix(stem_rows, scale):
    t = doc.add_table(rows=1 + len(stem_rows), cols=1 + len(scale))
    t.style = "Table Grid"
    hdr = t.rows[0].cells
    hdr[0].text = ""
    for i, s in enumerate(scale):
        hdr[i + 1].text = ""
        add_runs(hdr[i + 1].paragraphs[0], f"**{s}**")
    for r, row in enumerate(stem_rows):
        t.rows[r + 1].cells[0].text = row
    return t


# ------------------------------------------------------------------ content
doc.add_paragraph("Survey Title Goes Here", style="Title")

help_box([
    "This template shows the recommended format for doctoqsf. Lines like this one, in [Note: ...], are ignored by the converter — delete them or keep them as reminders.",
    "Heading 1 = a new block.  Numbered items (1.) = questions.  Lettered items (a.) = answer choices.  Plain paragraphs = descriptive text.",
    "{Name} sets the variable name.  [=n] sets the recode value.  [If Q3 = Yes] adds display logic.  See WORD_FORMAT.md for every marker.",
])

doc.add_heading("Introduction", level=1)
para("Thank you for taking this survey. It will take about 10 minutes. Your responses are confidential.")
para("Please contact **Name** at email@example.edu with any questions.")

doc.add_heading("Consent", level=1)
q("{Consent} Do you agree to participate in this survey? [Required]")
c("I agree to participate [=1]")
c("I do not agree to participate [=0] [End survey]")

doc.add_heading("Background", level=1)
q("{DegreeProgram} Which degree program are you currently enrolled in? [Required]")
c("Bachelor of Social Work (BSW)")
c("Master of Social Work (MSW)")
q("{PostBSW} [If Q2 = BSW] Do you plan to pursue an MSW after your BSW?")
c("Yes [=1]")
c("No [=0]")
c("Unsure [=2]")
q("{Format} What is the format of your degree program? Select all that apply.")
c("In person {Format_InPerson}")
c("Online {Format_Online}")
c("Hybrid {Format_Hybrid}")
c("Other: ____")
c("*None of the above* [Exclusive]")
q("{Employed} Are you currently employed in child welfare?")
c("Yes")
c("No")
c("[If yes] Which setting are you employed in?", level=2)
c("State or county agency", level=3)
c("Private agency", level=3)
c("Other (please specify)", level=3)
para("[Page break]")
q("{University} Please select your university. [Dropdown]")
c("Central Michigan University")
c("Michigan State University")
c("University of Michigan")
c("Wayne State University")

doc.add_heading("Knowledge and Attitudes", level=1)
para("*The next questions ask about your knowledge of child welfare practice.*")
q("{Knowledge} Please rate your level of knowledge on the following items:")
matrix(
    ["Components of the practice model {KNOWModel}", "Risk factors for child maltreatment {KNOWRisk}", "Maltreatment prevention strategies {KNOWPrevention}"],
    ["Not at all knowledgeable [=1]", "Slightly knowledgeable [=2]", "Somewhat knowledgeable [=3]", "Very knowledgeable [=4]"],
)
q("{Satisfaction} Overall, how satisfied are you with your program?")
c("Very satisfied [=5]")
c("Somewhat satisfied [=4]")
c("Neither satisfied nor dissatisfied [=3]")
c("Somewhat dissatisfied [=2]")
c("Very dissatisfied [=1]")
c("*Not applicable* [=99]")

doc.add_heading("Your Experience", level=1)
q("{Pantry} Did you use the campus food pantry this year?")
c("Yes")
c("No [Skip to Q11]")
q("{PantryUse} How often did you use the food pantry?")
c("Once")
c("A few times")
c("Monthly or more")
q("{Staff} Please share how many staff work in your program: [Form] [Number]")
c("Full time")
c("Part time")
q("{Age} What is your age in years? [Number]")
q("{Zip} What is your current zip code? [Zip]")
q("{Comments} Is there anything else you would like to share? [Essay]")

doc.add_heading("Thank You", level=1)
para("Thank you for completing the survey!")

doc.save("templates/Survey_Template.docx")
print("wrote templates/Survey_Template.docx")
