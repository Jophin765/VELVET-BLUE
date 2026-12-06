from django import template

from apps.music.utils import fmt_duration

register = template.Library()


@register.filter
def dur(seconds):
    return fmt_duration(seconds)
