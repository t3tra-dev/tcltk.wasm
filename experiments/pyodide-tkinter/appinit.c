/* CPython calls this hook from _tkinter.create() for each interpreter. */
#include <string.h>
#include <tcl.h>
#include <tk.h>
#include "tclWasm.h"

static int
YieldToHost(Tcl_Interp *interp, ClientData unused)
{
    (void)unused;
    Tcl_Interp *owner = interp;
    while (owner && !Tcl_FindCommand(owner, "::tkinter_webloop_yield", NULL, TCL_GLOBAL_ONLY)) {
        owner = Tcl_GetMaster(owner);
    }
    if (!owner) {
        Tcl_SetObjResult(interp, Tcl_NewStringObj("host wait callback unavailable", -1));
        return TCL_ERROR;
    }
    int status = Tcl_EvalEx(owner, "::tkinter_webloop_yield", -1, TCL_EVAL_GLOBAL);
    if (status != TCL_OK && owner != interp) {
        Tcl_TransferResult(owner, status, interp);
    }
    return status;
}

int
Tcl_AppInit(Tcl_Interp *interp)
{
    TclWasm_SetWaitProc(YieldToHost, NULL);
    if (Tcl_Init(interp) != TCL_OK) {
        return TCL_ERROR;
    }
    const char *skip = Tcl_GetVar(interp, "_tkinter_skip_tk_init", TCL_GLOBAL_ONLY);
    if (skip != NULL && strcmp(skip, "1") == 0) {
        return TCL_OK;
    }
    return Tk_Init(interp);
}
