out="$(netscript plugin doctor 2>&1)"
status=$?
printf '%s\n' "$out" | grep -E 'runtime registry|Plugin doctor failed|plugins:'
exit "$status"
