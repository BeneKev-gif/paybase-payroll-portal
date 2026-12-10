"""Makes a made-up, fillable HMRC-style starter checklist for testing and demos. No real person's data.
   python3 scripts/make-demo-starter.py tests/fixtures/demo-starter-checklist.pdf"""
import sys
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

out = sys.argv[1]
c = canvas.Canvas(out, pagesize=A4)
f = c.acroForm
c.setTitle("Starter Checklist (made-up demo)")

def label(x, y, s, size=10, bold=False):
    c.setFont("Helvetica-Bold" if bold else "Helvetica", size); c.drawString(x, y, s)

def text(name, x, y, value, w=300):
    f.textfield(name=name, x=x, y=y - 6, width=w, height=20, value=value, borderWidth=0.5, fontSize=10)

def tick(name, x, y, on):
    f.checkbox(name=name, x=x, y=y - 2, size=12, checked=on, buttonStyle="check", borderWidth=0.5)

# Page 1 (a different layout from the agency copies: generic field names, labels on the left)
label(200, 800, "Starter Checklist", 16, True)
label(40, 770, "Demo Bistro Ltd new starter form. Made-up example for testing.", 9)
label(40, 735, "Employee's personal details", 12, True)
rows = [("Last name", "Example"), ("First names", "Jamie Lee"), ("Date of birth", "14/03/1998"), ("Home address", "12 Sample Road"), ("", "Testford"),
        ("Postcode", "ZZ9 9ZZ"), ("Country", "United Kingdom"), ("National Insurance number", "AB 12 34 56 C"), ("Employment start date", "05/01/2027")]
y = 705
for i, (lab, val) in enumerate(rows):
    if lab: label(40, y, lab)
    text(f"Text{i + 1}", 230, y, val)
    y -= 26
label(40, y, "Gender"); tick("Check1", 230, y, False); label(246, y, "Male"); tick("Check2", 300, y, True); label(316, y, "Female")
y -= 40
label(40, y, "Employee Statement", 12, True); y -= 22
label(40, y, "Choose the statement that applies to you, either A, B or C, and tick the appropriate box.", 9); y -= 24
for k, s in enumerate("ABC"):
    tick(f"Check{3 + k}", 40 + k * 175, y, s == "B"); label(58 + k * 175, y, f"Statement {s} applies to me", 9)
c.showPage()

# Page 2
label(240, 800, "Student Loans", 14, True)
label(40, 770, "9. Tell us if any of the following statements apply to you", 10)
tick("Check6", 40, 740, True); label(60, 740, "If No, tick this box and go to question 10")
tick("Check7", 40, 716, False); label(60, 716, "If Yes, tick this box and go straight to the Declaration")
label(40, 685, "10. Tick the Student Loans that you have", 10)
for k, (s, x) in enumerate([("Plan 1", 40), ("Plan 2", 120), ("Plan 4", 200), ("Postgraduate Loan", 280)]):
    tick(f"Check{8 + k}", x, 660, s == "Plan 2"); label(x + 18, 660, s)
label(40, 610, "Declaration", 12, True)
tick("Check12", 40, 585, True); label(60, 585, "I confirm that the information I've given on this form is correct.")
label(40, 555, "Full name"); text("Text10", 110, 555, "Jamie Lee Example", 250)
label(380, 555, "Date"); text("Text11", 415, 555, "02/01/2027", 120)
c.save()
