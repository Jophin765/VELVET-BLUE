from django import forms
from django.contrib.auth.forms import UserCreationForm

from .models import UserSettings


class RegisterForm(UserCreationForm):
    pass


class SettingsForm(forms.ModelForm):
    class Meta:
        model = UserSettings
        fields = ["theme", "animation_intensity", "reduced_motion", "default_volume",
                  "visualizer_style", "show_intro"]
        widgets = {"default_volume": forms.NumberInput(attrs={"type": "range", "min": 0, "max": 100})}
