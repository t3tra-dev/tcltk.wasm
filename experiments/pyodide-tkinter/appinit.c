/* CPython calls this hook from _tkinter.create() for each interpreter. */
#include <string.h>
#include <tcl.h>
#include <tk.h>
#include "tclWasm.h"

/* Implemented inside _tkinter.c, where CPython's Tcl lock is accessible. */
extern int WebSleep(Tcl_Interp *interp, int milliseconds, ClientData unused);

static int
YieldToHost(Tcl_Interp *interp, ClientData unused)
{
    return WebSleep(interp, -1, unused);
}

int
Tcl_AppInit(Tcl_Interp *interp)
{
    TclWasm_SetWaitProc(YieldToHost, NULL);
    TclWasm_SetSleepProc(WebSleep, NULL);
    if (Tcl_Init(interp) != TCL_OK) {
        return TCL_ERROR;
    }
    const char *skip = Tcl_GetVar(interp, "_tkinter_skip_tk_init", TCL_GLOBAL_ONLY);
    if (skip != NULL && strcmp(skip, "1") == 0) {
        return TCL_OK;
    }
    return Tk_Init(interp);
}
