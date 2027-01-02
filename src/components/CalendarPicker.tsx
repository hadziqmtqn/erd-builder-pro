"use client"

import * as React from "react"
import { Clock2Icon, Trash2 } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Card, CardContent, CardFooter } from "@/components/ui/card"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"

// The month and year pickers are react-day-picker's native selects, as in the shadcn Date of Birth example: the browser
// draws their lists above every layer, so they can never open behind the popover that holds the calendar (BUG-131).
const thisYear = new Date().getFullYear()
const startMonth = new Date(thisYear - 50, 0)
const endMonth = new Date(thisYear + 49, 11)

interface CalendarPickerProps {
  date?: string;
  allDay?: boolean;
  timeFrom?: string | null;
  timeTo?: string | null;
  onSelect: (attrs: any) => void;
  onDelete: () => void;
}

export function CalendarPicker({ 
  date, 
  allDay = true,
  timeFrom,
  timeTo,
  onSelect, 
  onDelete 
}: CalendarPickerProps) {
  const selectedDate = React.useMemo(() => {
    if (date) return new Date(date)
    return undefined
  }, [date])

  const [currentMonth, setCurrentMonth] = React.useState<Date>(
    selectedDate || new Date()
  )

  const handleSelect = (val: Date | undefined) => {
    if (val) {
      onSelect({
        date: val.toISOString()
      })
    }
  }

  return (
    <Card size="sm" className="mx-auto w-fit">
      <CardContent className="p-0">
        <Calendar
          mode="single"
          selected={selectedDate}
          onSelect={handleSelect}
          month={currentMonth}
          onMonthChange={setCurrentMonth}
          captionLayout="dropdown"
          startMonth={startMonth}
          endMonth={endMonth}
        />
      </CardContent>
      {!allDay && (
        <CardFooter className="border-t bg-card p-4 pb-2">
          <FieldGroup className="w-full">
            <Field className="w-full">
              <FieldLabel htmlFor="time-picker">Time</FieldLabel>
              <InputGroup className="w-full">
                <InputGroupInput
                  id="time-picker"
                  type="time"
                  step="1"
                  value={timeFrom || "10:30:00"}
                  onChange={(e) => onSelect({ timeFrom: e.target.value })}
                  className="appearance-none w-full [&::-webkit-calendar-picker-indicator]:hidden [&::-webkit-calendar-picker-indicator]:appearance-none"
                />
                <InputGroupAddon>
                  <Clock2Icon className="text-muted-foreground" />
                </InputGroupAddon>
              </InputGroup>
            </Field>
          </FieldGroup>
        </CardFooter>
      )}

      <CardFooter className="flex items-center justify-between border-t p-4">
        <button 
          onClick={() => {
            if (allDay) {
              onSelect({ 
                allDay: false, 
                timeFrom: timeFrom || "10:30:00" 
              });
            } else {
              onSelect({ allDay: true });
            }
          }}
          className="flex items-center gap-2 group"
        >
          <div className={`w-7 h-4 rounded-full p-0.5 transition-colors relative ${allDay ? 'bg-primary' : 'bg-muted-foreground/30'}`}>
            <div className={`w-3 h-3 bg-knob rounded-full transition-colors ${allDay ? 'translate-x-3' : 'translate-x-0'}`} />
          </div>
          <span className="text-sm font-medium text-muted-foreground group-hover:text-foreground transition-colors">All-day</span>
        </button>

        <Button aria-label="Remove date" 
          variant="ghost" 
          size="icon-xs" 
          className="text-destructive hover:bg-destructive/10"
          onClick={() => onDelete()}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </CardFooter>
    </Card>
  )
}
