# The dialog coroutine yields before entering Tcl's nested event loop. The
# original Tk script resumes after its own button or close handler sets name.
namespace eval ::tkinter::webloop {
    proc answer {coroutine args} {
        variable answered
        set answered($coroutine) 1
    }

    proc wait {name window} {
        set coroutine [info coroutine]
        if {$coroutine ni {::tkinter::webloop::dialog ::tkinter::webloop::confirmation}} {
            tailcall ::vwait $name
        }
        variable answered
        set answered($coroutine) 0
        set trace [list ::tkinter::webloop::answer $coroutine]
        trace add variable $name {write unset} $trace
        try {
            if {[yield $window] eq "cancel"} {
                return -code error "Tk dialog cancelled"
            }
        } finally {
            trace remove variable $name {write unset} $trace
            unset answered($coroutine)
        }
    }

    # The file chooser can ask a second question from a button or idle handler.
    # Keep the rest of that handler (e.g. deciding whether to overwrite) on its
    # own Tcl stack until the message box has an answer.
    proc fileEvent {name arguments body} {
        proc ${name}Impl $arguments $body
        interp alias {} $name {} ::tkinter::webloop::invokeFileEvent ${name}Impl
    }

    proc invokeFileEvent {handler args} {
        if {[info commands dialog] ne "" && [info coroutine] eq ""
                && [info commands confirmation] eq ""} {
            tailcall coroutine ::tkinter::webloop::confirmation $handler {*}$args
        }
        tailcall $handler {*}$args
    }

    proc ready {} {
        variable answered
        set child ::tkinter::webloop::confirmation
        if {[info exists answered($child)] && $answered($child)} {
            $child resume
        }
        return $answered(::tkinter::webloop::dialog)
    }

    proc cancel {name} {
        if {[info commands $name] ne ""} {
            catch {$name cancel}
        }
    }
}
